'use strict';

const { createHash } = require('node:crypto');
const assets = /* SWARM_ASSETS */ {};

function swarmAsset(request, frame, target) {
    if (request.method !== 'GET' || frame.protocol !== 'plugin:' ||
        target.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) ||
        target.username || target.password || !target.port ||
        frame.hostname !== `swarm--swarm_board-${target.port}` ||
        frame.pathname !== target.pathname) return;
    return Object.hasOwn(assets, frame.pathname) ? assets[frame.pathname] : undefined;
}

function localizeAsset(asset, bytes) {
    if (bytes.length !== asset.size || createHash('sha256').update(bytes).digest('hex') !== asset.sha256) return;
    const parts = [];
    let cursor = 0;
    for (const [offset, source, target] of asset.edits) {
        const end = offset + Buffer.byteLength(source);
        if (offset < cursor || bytes.toString('utf8', offset, end) !== source) return;
        parts.push(bytes.subarray(cursor, offset), Buffer.from(target));
        cursor = end;
    }
    parts.push(bytes.subarray(cursor));
    return Buffer.concat(parts);
}

// Only the four factory assets are inspected. API data, redirects, narrator
// documents, cookies, and the iframe's origin and sandbox stay on their factory paths.
async function localizeSwarmResponse(request, frame, target, response, timeoutMs = 5000) {
    const asset = swarmAsset(request, frame, target);
    if (response.bodyUsed || request.signal?.aborted || !asset || response.status !== 200 || !response.body ||
        response.headers.get('content-type')?.split(';')[0].trim() !== asset.mime ||
        response.headers.has('content-encoding') || response.headers.has('content-range')) return response;
    const length = response.headers.get('content-length');
    if (length !== null && Number(length) !== asset.size) return response;
    const deadline = Date.now() + timeoutMs;
    let reader, timer;
    let stopped = false;
    function stop() {
        if (stopped) return;
        stopped = true;
        // Cancel settles pending reads, but its promise can wait for the original branch.
        void reader.cancel().catch(() => {});
    }
    const chunks = [];
    let size = 0;
    try {
        reader = response.clone().body.getReader();
        timer = setTimeout(stop, timeoutMs);
        request.signal?.addEventListener('abort', stop, { once: true });
        for (;;) {
            const { done, value } = await reader.read();
            if (stopped || Date.now() >= deadline) {
                stop();
                return response;
            }
            if (done) break;
            size += value.byteLength;
            if (size > asset.size) {
                stop();
                return response;
            }
            chunks.push(Buffer.from(value));
        }
    } catch {
        return response;
    } finally {
        clearTimeout(timer);
        request.signal?.removeEventListener('abort', stop);
        reader?.releaseLock();
    }
    const localized = localizeAsset(asset, Buffer.concat(chunks, size));
    if (!localized) return response;
    void response.body.cancel().catch(() => {});
    const headers = new Headers(response.headers);
    for (const name of ['content-length', 'transfer-encoding', 'etag', 'last-modified', 'content-md5', 'digest',
        'content-digest', 'repr-digest']) headers.delete(name);
    headers.set('cache-control', 'no-store');
    return new Response(localized, { status: response.status, statusText: response.statusText, headers });
}

module.exports = { localizeSwarmResponse, localizeAsset, swarmAsset };
