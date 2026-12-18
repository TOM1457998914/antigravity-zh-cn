'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const { proxy, templates } = JSON.parse(fs.readFileSync(0, 'utf8'));
const mod = { exports: {} };
const context = { module: mod, require, Buffer, Response, Headers, Request, setTimeout, clearTimeout };
vm.runInNewContext(proxy + '\nmodule.exports.manifest = assets;', context);
const { localizeSwarmResponse, manifest } = mod.exports;

const frame = new URL('plugin://swarm--swarm_board-4149/');
const loopback = new URL('http://127.0.0.1:4149/');
const request = new Request(frame);
const payload = '<button>Overview</button><p>Overview</p><iframe sandbox="allow-scripts"></iframe>';
const encoded = Buffer.from(payload);
const edit = [encoded.indexOf('Overview'), 'Overview', '概览'];
const original = manifest['/'];
manifest['/'] = {
    ...original, size: encoded.length, sha256: crypto.createHash('sha256').update(encoded).digest('hex'), edits: [edit],
};

function response(text = payload, init = {}) {
    return new Response(text, {
        headers: { 'Content-Type': 'text/html', 'Content-Security-Policy': "frame-src 'none'",
            'ETag': '"fixture"', 'Set-Cookie': 'synthetic=1; HttpOnly' },
        ...init,
    });
}

async function run() {
    const localized = await localizeSwarmResponse(request, frame, loopback, response());
    assert.equal(await localized.text(), '<button>概览</button><p>Overview</p><iframe sandbox="allow-scripts"></iframe>');
    assert.equal(localized.headers.get('Content-Security-Policy'), "frame-src 'none'");
    assert.equal(localized.headers.get('Set-Cookie'), 'synthetic=1; HttpOnly');
    assert.equal(localized.headers.get('ETag'), null);

    for (const [address, upstream, method, input] of [
        ['plugin://weather--forecast-4149/', loopback, 'GET', response()],
        ['plugin://swarm--swarm_board-4150/', loopback, 'GET', response()],
        [frame, 'http://localhost.example.invalid:4149/', 'GET', response()],
        [frame, 'https://127.0.0.1:4149/', 'GET', response()],
        [frame, 'http://user' + '@' + '127.0.0.1:4149/', 'GET', response()],
        [frame, loopback, 'POST', response()],
        [loopback, loopback, 'GET', response()],
        [frame, loopback, 'GET', response(payload.replace('Overview', 'Unproven'))],
        [frame, loopback, 'GET', response(payload.repeat(20))],
        [frame, loopback, 'GET', response(null, { status: 302, headers: { Location: '/elsewhere' } })],
        [frame, loopback, 'GET', response(payload, { headers: { 'Content-Type': 'application/json' } })],
        ['plugin://swarm--swarm_board-4149/api/swarm', new URL('/api/swarm', loopback), 'GET',
            response(JSON.stringify({ member: 'Coordinator', channel: 'All channels', post: 'No posts yet',
                filename: 'Copy.gif', narrator: '<h1>Overview</h1>', activity: 'Waiting for posts' }))],
    ]) {
        assert.equal(await localizeSwarmResponse(new Request(address, { method }), new URL(address), new URL(upstream), input), input);
        await input.body?.cancel();
    }

    for (const abort of [false, true]) {
        let stream;
        const controller = new AbortController();
        const req = new Request(frame, { signal: controller.signal });
        const input = response(new ReadableStream({ start(c) { stream = c; c.enqueue(encoded); } }));
        const pending = localizeSwarmResponse(req, frame, loopback, input, abort ? 5000 : 25);
        if (abort) setTimeout(() => controller.abort(), 5);
        const watchdog = setTimeout(() => assert.fail('clone read stalled'), 1000);
        assert.equal(await pending, input);
        clearTimeout(watchdog);
        stream.enqueue(Buffer.from('tail'));
        stream.close();
        assert.equal(await input.text(), payload + 'tail');
    }
    const consumed = response();
    await consumed.text();
    const locked = response();
    const lock = locked.body.getReader();
    const failed = response(new ReadableStream({ pull(c) { c.error(new Error('read failed')); } }));
    const large = response(payload.repeat(20));
    for (const input of [consumed, locked, failed, large]) {
        assert.equal(await localizeSwarmResponse(request, frame, loopback, input), input);
    }
    lock.releaseLock();
    assert.equal(await locked.text(), payload);
    assert.equal(await large.text(), payload.repeat(20));

    // Evaluate only audited template expressions from the manifest in V8.
    const filename = 'Export GIF & $1.gif';
    const sampleFilename = 'example.gif';
    const expectedWithOriginalFilename = [
        `正在导出 ${filename}…`, `正在渲染 ${filename}…`, '正在导出，已完成 50%', `下载 ${filename}`,
    ];
    for (const [i, { offset, source, replacement, sample, expected }] of templates.entries()) {
        assert.ok(manifest['/app.js'].edits.some(edit => edit[0] === offset && edit[1] === source && edit[2] === replacement));
        const evaluate = (body, name) => new Function('filename', 'i', 'plan', 'return `' + body + '`;')(name, 0, [1, 2]);
        assert.equal(evaluate(source, sampleFilename), sample);
        assert.equal(evaluate(replacement, sampleFilename), expected);
        assert.equal(evaluate(replacement, filename), expectedWithOriginalFilename[i]);
    }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
