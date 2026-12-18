/**
 * 極簡 DOM / Window 測試替身，只實作 tv/tv-app.ts 需要嘅 API。
 * 目的：喺 Node + c8 覆蓋率工具下直接執行 bootTvApp()，唔使新增 jsdom 依賴。
 */
import { parseDocument } from "htmlparser2";

const KEY_CODES = {
  ArrowUp: 38,
  ArrowDown: 40,
  ArrowLeft: 37,
  ArrowRight: 39,
  Enter: 13,
  Escape: 27,
};

function dataAttribute(prop) {
  return `data-${String(prop).replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`)}`;
}

function matchesSelector(element, selector) {
  const text = selector.trim();
  let index = 0;
  if (!text) return false;
  while (index < text.length) {
    const rest = text.slice(index);
    if (rest[0] === "#") {
      const match = /^#([\w-]+)/.exec(rest);
      if (!match || element.getAttribute("id") !== match[1]) return false;
      index += match[0].length;
    } else if (rest[0] === ".") {
      const match = /^\.([\w-]+)/.exec(rest);
      if (!match || !element.classList.contains(match[1])) return false;
      index += match[0].length;
    } else if (rest[0] === "[") {
      const match = /^\[([\w-]+)(?:="([^"]*)")?\]/.exec(rest);
      if (!match) return false;
      const [, name, value] = match;
      if (value === undefined) {
        if (!element.hasAttribute(name)) return false;
      } else if (element.getAttribute(name) !== value) {
        return false;
      }
      index += match[0].length;
    } else {
      const match = /^([A-Za-z][\w-]*)/.exec(rest);
      if (!match || element.tagName.toLowerCase() !== match[1].toLowerCase()) return false;
      index += match[0].length;
    }
  }
  return true;
}

class FakeClassList {
  constructor(element) {
    this.element = element;
  }

  _parts() {
    return (this.element.getAttribute("class") || "").split(/\s+/).filter(Boolean);
  }

  _set(parts) {
    this.element.setAttribute("class", parts.join(" "));
  }

  contains(name) {
    return this._parts().includes(name);
  }

  add(...names) {
    const parts = this._parts();
    for (const name of names) {
      if (name && !parts.includes(name)) parts.push(name);
    }
    this._set(parts);
  }

  remove(...names) {
    this._set(this._parts().filter((name) => !names.includes(name)));
  }

  toggle(name, force) {
    const on = force === undefined ? !this.contains(name) : Boolean(force);
    if (on) this.add(name);
    else this.remove(name);
    return on;
  }
}

class FakeStyle {
  constructor() {
    this.properties = new Map();
  }

  setProperty(name, value) {
    this.properties.set(name, String(value));
  }

  getPropertyValue(name) {
    return this.properties.get(name) ?? "";
  }
}

class FakeEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.bubbles = init.bubbles ?? true;
    this.cancelable = init.cancelable ?? true;
    this.target = init.target ?? null;
    this.currentTarget = null;
    this.defaultPrevented = Boolean(init.defaultPrevented);
    this.isComposing = Boolean(init.isComposing);
    this.key = init.key ?? "";
    this.keyCode = init.keyCode ?? 0;
    this.repeat = Boolean(init.repeat);
    this.altKey = Boolean(init.altKey);
    this.ctrlKey = Boolean(init.ctrlKey);
    this.metaKey = Boolean(init.metaKey);
    this.propagationStopped = false;
  }

  preventDefault() {
    if (this.cancelable) this.defaultPrevented = true;
  }

  stopPropagation() {
    this.propagationStopped = true;
  }
}

function emit(target, event) {
  if (!event.target) event.target = target;
  let node = target;
  while (node) {
    event.currentTarget = node;
    const listeners = node._listeners?.get(event.type) ?? [];
    for (const listener of [...listeners]) listener.call(node, event);
    if (event.propagationStopped || event.bubbles === false) break;
    node = node.parentNode ?? (node.ownerDocument && node !== node.ownerDocument ? node.ownerDocument : null);
  }
  return !event.defaultPrevented;
}

class FakeElement {
  constructor(tag, ownerDocument, attrs = {}) {
    this.tagName = String(tag).toUpperCase();
    this.nodeName = this.tagName;
    this.nodeType = 1;
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.childNodes = [];
    this._attrs = new Map();
    for (const [name, value] of Object.entries(attrs)) {
      this._attrs.set(name.toLowerCase(), value == null ? "" : String(value));
    }
    this._listeners = new Map();
    this.style = new FakeStyle();
    this.classList = new FakeClassList(this);
    this.offsetWidth = 100;
    this.dataset = new Proxy({}, {
      get: (_target, prop) => (
        typeof prop === "string" && this.hasAttribute(dataAttribute(prop))
          ? this.getAttribute(dataAttribute(prop))
          : undefined
      ),
      set: (_target, prop, value) => {
        this.setAttribute(dataAttribute(prop), value == null ? "" : String(value));
        return true;
      },
      ownKeys: () => [...this._attrs.keys()]
        .filter((name) => name.startsWith("data-"))
        .map((name) => name.slice(5).replace(/-([a-z])/g, (_m, ch) => ch.toUpperCase())),
      getOwnPropertyDescriptor: () => ({ configurable: true, enumerable: true }),
    });
  }

  get children() {
    return this.childNodes.filter((node) => node instanceof FakeElement);
  }

  get className() {
    return this.getAttribute("class") ?? "";
  }

  set className(value) {
    this.setAttribute("class", value == null ? "" : String(value));
  }

  get textContent() {
    return this.childNodes
      .map((node) => (typeof node === "string" ? node : node.textContent))
      .join("");
  }

  set textContent(value) {
    this._clearChildren();
    if (value !== "" && value !== null && value !== undefined) this.childNodes.push(String(value));
    this.ownerDocument?._reconcileActiveElement();
  }

  set innerHTML(html) {
    this._clearChildren();
    const parsed = parseDocument(String(html));
    for (const node of parsed.children) this._appendParsed(node);
    this.ownerDocument?._reconcileActiveElement();
  }

  _clearChildren() {
    for (const child of this.childNodes) {
      if (child instanceof FakeElement) child.parentNode = null;
    }
    this.childNodes = [];
  }

  _appendParsed(node) {
    if (node.type === "text") {
      if (node.data) this.childNodes.push(node.data);
      return;
    }
    if (node.type !== "tag" && node.type !== "script" && node.type !== "style") return;
    const element = new FakeElement(node.name, this.ownerDocument, node.attribs ?? {});
    for (const child of node.children ?? []) element._appendParsed(child);
    this.appendChild(element);
  }

  appendChild(child) {
    if (child instanceof FakeElement) child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }

  getAttribute(name) {
    const key = String(name).toLowerCase();
    return this._attrs.has(key) ? this._attrs.get(key) : null;
  }

  hasAttribute(name) {
    return this._attrs.has(String(name).toLowerCase());
  }

  setAttribute(name, value) {
    this._attrs.set(String(name).toLowerCase(), String(value));
  }

  removeAttribute(name) {
    this._attrs.delete(String(name).toLowerCase());
  }

  addEventListener(type, listener) {
    const list = this._listeners.get(type) ?? [];
    list.push(listener);
    this._listeners.set(type, list);
  }

  removeEventListener(type, listener) {
    const list = this._listeners.get(type);
    if (!list) return;
    this._listeners.set(type, list.filter((item) => item !== listener));
  }

  dispatchEvent(event) {
    return emit(this, event);
  }

  focus() {
    const doc = this.ownerDocument;
    if (!doc || doc.activeElement === this) return;
    doc.activeElement = this;
    this.dispatchEvent(new FakeEvent("focusin", { bubbles: true, target: this }));
  }

  blur() {
    const doc = this.ownerDocument;
    if (!doc || doc.activeElement !== this) return;
    doc.activeElement = doc.body;
    this.dispatchEvent(new FakeEvent("focusout", { bubbles: true, target: this }));
  }

  click() {
    this.dispatchEvent(new FakeEvent("click", { bubbles: true, target: this }));
  }

  closest(selector) {
    if (matchesSelector(this, selector)) return this;
    let node = this.parentNode;
    while (node instanceof FakeElement) {
      if (matchesSelector(node, selector)) return node;
      node = node.parentNode;
    }
    return null;
  }

  querySelectorAll(selector) {
    const parts = selector.trim().split(/\s+/);
    const last = parts.pop() ?? "";
    const matchesChain = (element) => {
      if (!matchesSelector(element, last)) return false;
      let ancestor = element.parentNode;
      for (let index = parts.length - 1; index >= 0; index -= 1) {
        while (ancestor instanceof FakeElement && !matchesSelector(ancestor, parts[index])) {
          ancestor = ancestor.parentNode;
        }
        if (!(ancestor instanceof FakeElement)) return false;
        ancestor = ancestor.parentNode;
      }
      return true;
    };
    const out = [];
    const walk = (element) => {
      for (const child of element.children) {
        if (matchesChain(child)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

function isConnectedTo(node, doc) {
  let current = node;
  while (current) {
    if (current === doc) return true;
    current = current.parentNode;
  }
  return false;
}

class FakeDocument {
  constructor() {
    this.nodeType = 9;
    this.ownerDocument = null;
    this.parentNode = null;
    this.defaultView = null;
    this._listeners = new Map();
    this.documentElement = new FakeElement("html", this);
    this.documentElement.parentNode = this;
    this.body = new FakeElement("body", this);
    this.documentElement.appendChild(this.body);
    this.activeElement = this.body;
  }

  _reconcileActiveElement() {
    if (
      this.activeElement
      && this.activeElement !== this.body
      && !isConnectedTo(this.activeElement, this)
    ) {
      this.activeElement = this.body;
    }
  }

  createElement(tag) {
    return new FakeElement(tag, this);
  }

  _walkElements() {
    const out = [];
    const walk = (element) => {
      out.push(element);
      for (const child of element.children) walk(child);
    };
    walk(this.documentElement);
    return out;
  }

  getElementById(id) {
    return this._walkElements().find((element) => element.getAttribute("id") === id) ?? null;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector) {
    return this.documentElement.querySelectorAll(selector);
  }

  addEventListener(type, listener) {
    const list = this._listeners.get(type) ?? [];
    list.push(listener);
    this._listeners.set(type, list);
  }

  removeEventListener(type, listener) {
    const list = this._listeners.get(type);
    if (!list) return;
    this._listeners.set(type, list.filter((item) => item !== listener));
  }

  dispatchEvent(event) {
    return emit(this, event);
  }
}

export function createFakeTvDocument(bodyHtml = '<div id="tv-root"></div>') {
  const doc = new FakeDocument();
  doc.body.innerHTML = bodyHtml;
  doc.activeElement = doc.body;
  return doc;
}

export function createFakeKeydownEvent(key, init = {}) {
  return new FakeEvent("keydown", {
    ...init,
    key,
    keyCode: init.keyCode ?? KEY_CODES[key] ?? 0,
    bubbles: true,
  });
}

export function createFakeTvWindow(doc, options = {}) {
  const listeners = new Map();
  const intervals = new Map();
  let nextTimerId = 1;
  const clock = { now: 1_000_000 };
  const storageData = new Map(Object.entries(options.storage ?? {}));
  const defaultStorage = {
    getItem(key) {
      return storageData.has(key) ? storageData.get(key) : null;
    },
    setItem(key, value) {
      storageData.set(key, String(value));
    },
  };
  const win = {
    innerWidth: options.innerWidth ?? 1920,
    innerHeight: options.innerHeight ?? 1080,
    localStorage: options.localStorage ?? defaultStorage,
    addEventListener(type, listener) {
      const list = listeners.get(type) ?? [];
      list.push(listener);
      listeners.set(type, list);
    },
    removeEventListener(type, listener) {
      const list = listeners.get(type);
      if (!list) return;
      listeners.set(type, list.filter((item) => item !== listener));
    },
    setInterval(callback) {
      const id = nextTimerId;
      nextTimerId += 1;
      intervals.set(id, callback);
      return id;
    },
    clearInterval(id) {
      intervals.delete(id);
    },
    _dispatch(type) {
      for (const listener of [...(listeners.get(type) ?? [])]) listener({ type });
    },
    _resize(width, height) {
      win.innerWidth = width;
      win.innerHeight = height;
      win._dispatch("resize");
    },
    _orientationChange() {
      win._dispatch("orientationchange");
    },
    _advance(ms) {
      clock.now += ms;
      for (const [id, callback] of [...intervals]) {
        if (intervals.has(id)) callback();
      }
    },
    _clock: clock,
    _intervals: intervals,
    _installClock() {
      const realNow = Date.now;
      Date.now = () => clock.now;
      return () => {
        Date.now = realNow;
      };
    },
    _dispose() {
      intervals.clear();
      listeners.clear();
    },
  };
  if (doc) doc.defaultView = win;
  return win;
}
