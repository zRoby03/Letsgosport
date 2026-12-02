const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

function privacyContext(saved) {
    const nodes = new Map();
    const node = id => {
        if (!nodes.has(id)) nodes.set(id, { hidden: true, events: {}, addEventListener(name, fn) { this.events[name] = fn; } });
        return nodes.get(id);
    };
    const storage = new Map(saved ? [['lgs_privacy_v1', JSON.stringify(saved)]] : []);
    const scripts = [];
    let reloads = 0, requests = 0;
    const document = {
        readyState: 'complete',
        getElementById: id => id === 'google-verification-script' ? scripts.find(script => script.id === id) : node(id),
        createElement: () => ({}), head: { appendChild: script => scripts.push(script) }
    };
    const window = { app: { apiRequest: async () => { requests++; return { recaptchaSiteKey: 'synthetic-public-key' }; } },
        location: { reload() { reloads++; } } };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/privacy.js'), 'utf8'), {
        window, document, localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) }
    });
    return { window, node, scripts, storage, requests: () => requests, reloads: () => reloads };
}

test('no Google request before permission; refusal persists and leaves Google unloaded', async () => {
    const page = privacyContext();
    assert.equal(page.node('cookie-notice').hidden, false);
    await page.window.app.loadGoogleVerification();
    assert.equal(page.requests(), 0);
    page.node('cookie-essential').events.click();
    assert.equal(JSON.parse(page.storage.get('lgs_privacy_v1')).google, false);
    assert.equal(page.node('cookie-notice').hidden, true);
    assert.equal(page.scripts.length, 0);
});

test('Google loads only for an explicitly requested verification; revocation reloads', async () => {
    const page = privacyContext();
    page.node('cookie-google').events.click();
    assert.equal(page.scripts.length, 0);
    await page.window.app.loadGoogleVerification();
    await page.window.app.loadGoogleVerification();
    assert.equal(page.scripts.length, 1);
    assert.equal(page.requests(), 1);
    page.node('cookie-settings').events.click();
    assert.equal(page.node('cookie-notice').hidden, false);
    page.node('cookie-essential').events.click();
    assert.equal(page.reloads(), 1);
    assert.equal(page.window.app.googleVerificationAllowed(), false);
});

test('expired preference is requested again; valid refusal is respected', () => {
    assert.equal(privacyContext({ version: 1, at: Date.now() - 181 * 86400000, google: true }).node('cookie-notice').hidden, false);
    assert.equal(privacyContext({ version: 1, at: Date.now(), google: false }).node('cookie-notice').hidden, true);
});
