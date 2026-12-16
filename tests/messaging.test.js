// Run with node --test tests/messaging.test.js. Keep Node fixtures outside the add-on.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function background() {
    let receive, beforeSend;
    const browser = {
        runtime: { onMessage: { addListener(fn) { receive = fn; } } },
        windows: { onRemoved: { addListener() {} } },
        composeAction: { disable() {}, enable() {}, openPopup() { return true; } },
        storage: { local: { get: async () => ({}) } },
        compose: {
            onBeforeSend: { addListener(fn) { beforeSend = fn; } },
            getComposeDetails: async id => ({
                to: [id + "@example.test"], cc: [], bcc: [], replyTo: [], followupTo: []
            }),
            listAttachments: async id => [{ name: id + ".txt" }]
        }
    };
    class DOMParser {
        parseFromString() { return { body: null }; }
    }
    const file = path.join(__dirname, "../confirm-address/scripts/background.js");
    vm.runInNewContext(fs.readFileSync(file, "utf8"), { browser, DOMParser });
    return { receive, beforeSend };
}

test("unrelated messages leave the response channel free synchronously", () => {
    const { receive } = background();
    assert.equal(receive({ message: "OTHER" }), false);
    assert.equal(receive(null), false);
});

test("each concurrent request replies only to its own popup", async () => {
    const { receive } = background();
    await Promise.all([1, 2].map(async tabId => {
        const data = await receive({ message: "GET_RECIPIENTS", tabId });
        assert.equal(data.recipients.length, 1);
        assert.equal(data.recipients[0].address, tabId + "@example.test");
        assert.equal(data.attachments[0].name, tabId + ".txt");
    }));
});

test("decisions settle only the matching send and never claim a reply", async () => {
    const { receive, beforeSend } = background();
    const first = beforeSend({ id: 1 });
    const second = beforeSend({ id: 2 });
    const decide = (tabId, confirmed) => receive({ message: "USER_CHECKED", tabId, confirmed });
    assert.equal(decide(2, false), false);
    assert.equal(decide(2, true), false);
    assert.equal(decide(1, true), false);
    assert.equal((await first).cancel, false);
    assert.equal((await second).cancel, true);
});

function popup(getRecipients) {
    const messages = [];
    const closed = [];
    let dismiss;
    const control = { addEventListener() {} };
    const context = {
        URLSearchParams,
        console: { error() {} },
        translate() {},
        document: { caPopup: new Proxy({}, { get: () => control }) },
        window: {
            location: { search: "?tabId=42" },
            addEventListener(name, fn) { if (name === "pagehide") dismiss = fn; }
        },
        browser: {
            runtime: {
                async sendMessage(message) {
                    messages.push([message.message, message.tabId, message.confirmed]);
                    if (message.message === "GET_RECIPIENTS") return getRecipients();
                }
            },
            windows: {
                getCurrent: async () => ({ id: 7 }),
                remove: async id => closed.push(id)
            }
        }
    };
    const file = path.join(__dirname, "../confirm-address/scripts/popup.js");
    vm.runInNewContext(fs.readFileSync(file, "utf8"), context);
    return { messages, closed, dismiss };
}

test("a failed recipient request cancels and closes the separate check window", async () => {
    const { messages, closed } = popup(() => { throw new Error("Tab unavailable"); });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(messages, [["GET_RECIPIENTS", 42, undefined], ["USER_CHECKED", 42, false]]);
    assert.deepEqual(closed, [7]);
});

test("dismissing a pending check cancels once without closing the window twice", async () => {
    let reply;
    const pending = new Promise(resolve => { reply = resolve; });
    const { messages, closed, dismiss } = popup(() => pending);
    await new Promise(resolve => setImmediate(resolve));
    dismiss();
    dismiss();
    reply({});
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(messages, [["GET_RECIPIENTS", 42, undefined], ["USER_CHECKED", 42, false]]);
    assert.deepEqual(closed, []);
});
