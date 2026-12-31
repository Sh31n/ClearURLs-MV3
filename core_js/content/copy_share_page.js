/*
* ClearURLs
* Copyright (c) 2017-2025 Kevin Röbert
*
* This program is free software: you can redistribute it and/or modify
* it under the terms of the GNU Lesser General Public License as published by
* the Free Software Foundation, either version 3 of the License, or
* (at your option) any later version.
*
* This program is distributed in the hope that it will be useful,
* but WITHOUT ANY WARRANTY; without even the implied warranty of
* MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
* GNU Lesser General Public License for more details.
*
* You should have received a copy of the GNU Lesser General Public License
* along with this program.  If not, see <http://www.gnu.org/licenses/>.
*/

/*jshint esversion: 11 */
/*
* Share buttons: runs in the page and cleans the addresses that a script of the page copies.
* What the user selects and copies is left alone. If anything goes wrong, the page copies as before.
*/
(() => {
    const MAX_LENGTH = 5000;
    const MAX_WAIT = 1000;

    const waiting = new Map();
    let lastId = 0;

    window.addEventListener("clearurls-copied", event => {
        const {id, text} = JSON.parse(event.detail);
        waiting.get(id)?.(text);
    });

    function clean(text) {
        if (typeof text !== "string" || text.length > MAX_LENGTH || !/https?:\/\//i.test(text)) return Promise.resolve(text);

        return new Promise(resolve => {
            const id = ++lastId;
            const finish = result => {
                waiting.delete(id);
                resolve(result);
            };
            waiting.set(id, finish);
            const isUnanswered = window.dispatchEvent(new CustomEvent("clearurls-copy", {
                cancelable: true, detail: JSON.stringify({id, text})
            }));
            if (isUnanswered) finish(text);
            else setTimeout(finish, MAX_WAIT, text);
        });
    }

    function wrap(object, name, apply) {
        const descriptor = object && Object.getOwnPropertyDescriptor(object, name);
        if (typeof descriptor?.value !== "function") return;
        Object.defineProperty(object, name, {...descriptor, value: new Proxy(descriptor.value, {apply})});
    }

    async function cleanItem(item) {
        if (!item.types.includes("text/plain")) return item;

        const text = await (await item.getType("text/plain")).text();
        const cleaned = await clean(text);
        if (cleaned === text) return item;

        const data = {};
        for (const type of item.types) data[type] = await item.getType(type);
        data["text/plain"] = new Blob([cleaned], {type: "text/plain"});
        if (data["text/html"]) {
            const escape = value => value.replaceAll("&", "&amp;");
            const html = await data["text/html"].text();
            data["text/html"] = new Blob([html.replaceAll(escape(text), () => escape(cleaned)).replaceAll(text, () => cleaned)],
                {type: "text/html"});
        }
        return new ClipboardItem(data, {presentationStyle: item.presentationStyle});
    }

    const clipboard = typeof Clipboard === "undefined" ? null : Clipboard.prototype;
    const writeText = clipboard?.writeText;

    wrap(clipboard, "writeText", async (write, target, args) => {
        if (args.length) args = [await clean(String(args[0]))];
        return Reflect.apply(write, target, args);
    });

    wrap(clipboard, "write", async (write, target, args) => {
        let items = args[0];
        try {
            items = await Promise.all([...items].map(cleanItem));
        } catch (error) {
            items = args[0];
        }
        return Reflect.apply(write, target, [items]);
    });

    // The share window of the system.
    wrap(typeof Navigator === "undefined" ? null : Navigator.prototype, "share", async (share, target, args) => {
        const data = args[0];
        if (data && typeof data === "object") {
            const cleaned = {...data};
            for (const key of ["url", "text"]) {
                if (data[key] != null) cleaned[key] = await clean(String(data[key]));
            }
            args = [cleaned];
        }
        return Reflect.apply(share, target, args);
    });

    function getSelectedText() {
        let element = document.activeElement;
        while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
        if (element && typeof element.selectionStart === "number") {
            return element.value.slice(element.selectionStart, element.selectionEnd);
        }
        return String(getSelection());
    }

    // The older way. It cannot wait, so the clean address is written right after it.
    wrap(Document.prototype, "execCommand", (execute, target, args) => {
        if (!writeText || !navigator.clipboard || String(args[0]).toLowerCase() !== "copy") {
            return Reflect.apply(execute, target, args);
        }

        let text = getSelectedText();
        const readData = event => {
            text = event.clipboardData?.getData("text/plain") || text;
        };
        window.addEventListener("copy", readData);
        const isCopied = Reflect.apply(execute, target, args);
        window.removeEventListener("copy", readData);

        if (isCopied) {
            clean(text).then(cleaned => cleaned === text ? undefined
                : Reflect.apply(writeText, navigator.clipboard, [cleaned])).catch(() => {});
        }
        return isCopied;
    });
})();
