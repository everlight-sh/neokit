// client/stream.js
var sessions = new WeakMap;
var idPattern = /^[A-Za-z0-9_-]{1,64}$/;
function safeFragment(fragment) {
  if (fragment.querySelector("script,iframe,object,embed,base,style,link,meta"))
    return false;
  for (const element of fragment.querySelectorAll("*")) {
    for (const attribute of element.attributes) {
      const name = attribute.name.toLowerCase();
      if (name.startsWith("on") || name === "srcdoc")
        return false;
      if (/^(href|src|action|formaction|xlink:href|data|poster|cite|background|ping)$/.test(name) && /^(javascript|vbscript|data):/i.test(attribute.value.replace(/[\u0000-\u0020]/g, "")))
        return false;
    }
  }
  return true;
}
function startStreaming({ document: doc = globalThis.document, beforeReplace, afterReplace } = {}) {
  if (!doc)
    return () => {};
  let session = sessions.get(doc);
  if (!session) {
    const listeners = new Set;
    const process = () => {
      for (const marker of doc.querySelectorAll("template[data-web-ready]")) {
        const key = marker.dataset.webReady;
        const split = key.indexOf(":");
        const token = key.slice(0, split), id = key.slice(split + 1);
        const root = [...doc.querySelectorAll("[data-web-stream]")].find((node) => node.dataset.webStream === token);
        const payload = [...doc.querySelectorAll("template[data-web-fragment]")].find((node) => node.dataset.webFragment === key);
        const target = root && [...root.querySelectorAll("[data-web-boundary]")].find((node) => node.dataset.webBoundary === id);
        if (split < 1 || !idPattern.test(token) || !idPattern.test(id) || !payload || !target || target.dataset.webState !== "pending") {
          payload?.remove();
          marker.remove();
          continue;
        }
        const valid = safeFragment(payload.content);
        for (const listener2 of listeners)
          listener2.beforeReplace?.(target);
        if (valid)
          target.replaceChildren(payload.content);
        else
          target.textContent = "Could not load this section.";
        target.dataset.webState = valid && payload.dataset.webState === "ready" ? "ready" : "error";
        target.removeAttribute("aria-busy");
        target.dataset.webStreamedMs = String(doc.defaultView.performance.now());
        payload.remove();
        marker.remove();
        for (const listener2 of listeners)
          listener2.afterReplace?.(target);
        doc.dispatchEvent(new doc.defaultView.CustomEvent("web:streamed", { detail: { id, target, state: target.dataset.webState } }));
      }
      for (const marker of doc.querySelectorAll("template[data-web-stream-end]")) {
        const token = marker.dataset.webStreamEnd;
        const root = [...doc.querySelectorAll("[data-web-stream]")].find((node) => node.dataset.webStream === token);
        finish(root);
        marker.remove();
      }
    };
    const finish = (root) => {
      if (!root)
        return;
      root.removeAttribute("aria-busy");
      for (const target of root.querySelectorAll('[data-web-boundary][data-web-state="pending"]')) {
        target.dataset.webState = "error";
        target.removeAttribute("aria-busy");
        target.textContent = "Could not load this section.";
      }
    };
    const loaded = () => {
      process();
      for (const root of doc.querySelectorAll("[data-web-stream]"))
        finish(root);
    };
    const observer = new doc.defaultView.MutationObserver((records) => {
      if (records.some((record) => [...record.addedNodes].some((node) => node.nodeType === 1 && (node.matches?.("template[data-web-ready],template[data-web-stream-end]") || node.querySelector?.("template[data-web-ready],template[data-web-stream-end]")))))
        process();
    });
    observer.observe(doc, { childList: true, subtree: true });
    doc.addEventListener("DOMContentLoaded", loaded, { once: true });
    session = { listeners, process: () => {
      if (doc.readyState === "loading")
        process();
      else
        loaded();
    }, dispose() {
      observer.disconnect();
      doc.removeEventListener("DOMContentLoaded", loaded);
      sessions.delete(doc);
    } };
    sessions.set(doc, session);
  }
  const listener = { beforeReplace, afterReplace };
  session.listeners.add(listener);
  session.process();
  return () => {
    session.listeners.delete(listener);
    if (!session.listeners.size)
      session.dispose();
  };
}

// client/state.js
var stores = globalThis[Symbol.for("neokit.state")] ||= new Map;
function signal(initial) {
  let value = initial;
  const listeners = new Set;
  return {
    get: () => value,
    set(next) {
      const updated = typeof next === "function" ? next(value) : next;
      if (Object.is(updated, value))
        return value;
      value = updated;
      for (const listener of [...listeners])
        listener(value);
      return value;
    },
    subscribe(listener, { immediate = false } = {}) {
      listeners.add(listener);
      if (immediate)
        listener(value);
      return () => listeners.delete(listener);
    }
  };
}
function state(key, initial) {
  if (!key || typeof key !== "string")
    throw new TypeError("State needs a stable string key");
  if (!stores.has(key))
    stores.set(key, signal(typeof initial === "function" ? initial() : initial));
  return stores.get(key);
}
function createAction(url, { csrf, fetch: transport = globalThis.fetch, base = globalThis.location?.href } = {}) {
  const endpoint = new URL(url, base);
  if (endpoint.origin !== new URL(base).origin || !/^https?:$/.test(endpoint.protocol))
    throw new Error("Actions must use a same-origin HTTP URL");
  const pending = signal(false), error = signal(null);
  return { pending, error, async run(data, { method = "POST", optimistic } = {}) {
    if (pending.get())
      throw new Error("Action already pending");
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(method))
      throw new Error("Unsupported mutation method");
    pending.set(true);
    error.set(null);
    let rollback;
    try {
      rollback = optimistic?.(data);
      const response = await transport(endpoint, { method, credentials: "same-origin", headers: { "Content-Type": "application/json", "X-CSRF-Token": typeof csrf === "function" ? csrf() : csrf || "" }, body: JSON.stringify(data) });
      const type = response.headers.get("content-type") || "";
      const value = response.status === 204 ? null : type.includes("application/json") ? await response.json() : await response.text();
      if (!response.ok)
        throw Object.assign(new Error(value?.error || `Action failed (${response.status})`), { status: response.status, value });
      globalThis.document?.dispatchEvent(new CustomEvent("web:mutation", { detail: { url: String(endpoint) } }));
      return value;
    } catch (failure) {
      rollback?.();
      error.set(failure);
      throw failure;
    } finally {
      pending.set(false);
    }
  } };
}

// client/dom.js
function replaceContent(current, next) {
  const layouts = new Map([...current.querySelectorAll("[data-web-layout]")].map((node) => [node.dataset.webLayout, node]));
  const persistent = new Map([...current.querySelectorAll("[data-web-persist]")].map((node) => [node.dataset.webPersist, node]));
  function retain(root) {
    for (const placeholder of [...root.querySelectorAll("[data-web-layout]")]) {
      if (!root.contains(placeholder))
        continue;
      const existing = layouts.get(placeholder.dataset.webLayout);
      if (!existing)
        continue;
      const key = placeholder.dataset.webLayout;
      const oldOutlet = [...existing.querySelectorAll("[data-web-outlet]")].find((node) => node.dataset.webOutlet === key);
      const newOutlet = [...placeholder.querySelectorAll("[data-web-outlet]")].find((node) => node.dataset.webOutlet === key);
      if (!oldOutlet || !newOutlet)
        continue;
      retain(newOutlet);
      oldOutlet.replaceChildren(...newOutlet.childNodes);
      placeholder.replaceWith(existing);
    }
    for (const placeholder of [...root.querySelectorAll("[data-web-persist]")]) {
      const existing = persistent.get(placeholder.dataset.webPersist);
      if (existing && existing !== placeholder)
        placeholder.replaceWith(existing);
    }
  }
  retain(next);
  current.replaceChildren(...next.childNodes);
}
function syncMetadata(document2, page) {
  const managed = 'meta[name="description"],meta[name="robots"],meta[property^="og:"],meta[name^="twitter:"],link[rel="canonical"],script[type="application/ld+json"]';
  for (const node of document2.head.querySelectorAll(managed))
    node.remove();
  for (const source of page.head.querySelectorAll(managed)) {
    const copy = document2.importNode(source, true);
    copy.dataset.webHead = "";
    document2.head.append(copy);
  }
}

// client/realtime.js
function subscribe(href, { events, onStatus = () => {}, onReset = () => {}, onError = () => {}, pauseWhenHidden = true, maxBytes = 8192 } = {}) {
  const url = new URL(href, location.href);
  if (!["http:", "https:"].includes(url.protocol) || url.origin !== location.origin)
    throw new Error("Realtime requires a same-origin HTTP URL");
  if (!events || Object.keys(events).length < 1 || Object.keys(events).length > 16 || !Number.isInteger(maxBytes) || maxBytes < 1 || maxBytes > 65536)
    throw new Error("Invalid subscription bounds");
  for (const [name, handler] of Object.entries(events))
    if (!/^[\w.:-]{1,48}$/.test(name) || name.startsWith("neokit-") || typeof handler.validate !== "function" || typeof handler.receive !== "function")
      throw new Error("Events require named validators and receivers");
  let source, closed = false, paused = false, cursor = "", generation = 0, retryTimer, backoff = 1000;
  const report = (error) => onError(error instanceof Error ? error : new Error(String(error)));
  const close = () => {
    generation++;
    clearTimeout(retryTimer);
    source?.close();
    source = null;
  };
  const status = (value) => onStatus(value);
  const connect = () => {
    if (closed || paused || pauseWhenHidden && document.hidden)
      return;
    const current = ++generation;
    const target = new URL(url);
    if (cursor)
      target.searchParams.set("after", cursor);
    status("connecting");
    source = new EventSource(target.href);
    source.onopen = () => {
      if (current === generation) {
        backoff = 1000;
        status("live");
      }
    };
    source.onerror = () => {
      if (current !== generation)
        return;
      status("reconnecting");
      if (source.readyState === 2) {
        close();
        retryTimer = setTimeout(connect, backoff);
        backoff = Math.min(30000, backoff * 2);
      }
    };
    source.addEventListener("neokit-reset", () => {
      if (current !== generation)
        return;
      cursor = "";
      onReset();
    });
    for (const [name, handler] of Object.entries(events))
      source.addEventListener(name, (event) => {
        if (current !== generation || closed)
          return;
        try {
          if (typeof event.data !== "string" || new TextEncoder().encode(event.data).length > maxBytes)
            throw new Error("Realtime payload exceeds limit");
          const match = /^(\d{1,19})\.(\d{1,16})$/.exec(event.lastEventId || "");
          if (!match || !Number.isSafeInteger(Number(match[2])))
            throw new Error("Invalid realtime event ID");
          const before = /^(\d+)\.(\d+)$/.exec(cursor);
          if (before && before[1] === match[1] && Number(match[2]) <= Number(before[2]))
            return;
          const value = JSON.parse(event.data);
          if (!handler.validate(value))
            throw new Error(`Invalid ${name} event`);
          handler.receive(value, { id: event.lastEventId, event: name });
          cursor = event.lastEventId;
        } catch (error) {
          report(error);
        }
      });
  };
  const visibility = () => {
    if (!pauseWhenHidden || closed)
      return;
    if (document.hidden) {
      close();
      status("paused");
    } else if (!paused)
      connect();
  };
  const pagehide = () => {
    close();
  };
  const pageshow = () => {
    if (!closed && !source)
      connect();
  };
  document.addEventListener("visibilitychange", visibility);
  window.addEventListener("pagehide", pagehide);
  window.addEventListener("pageshow", pageshow);
  if (pauseWhenHidden && document.hidden)
    status("paused");
  else
    connect();
  return {
    pause() {
      if (closed || paused)
        return;
      paused = true;
      close();
      status("paused");
    },
    resume() {
      if (closed || !paused)
        return;
      paused = false;
      connect();
    },
    close() {
      if (closed)
        return;
      closed = true;
      close();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", pagehide);
      window.removeEventListener("pageshow", pageshow);
      status("closed");
    },
    get cursor() {
      return cursor;
    }
  };
}

// client/runtime.js
function navigationURL(href, base) {
  const url = new URL(href, base);
  const origin = new URL(base);
  return /^(https?:)$/.test(url.protocol) && url.origin === origin.origin ? url : null;
}
function formURL(action, entries, base) {
  const url = navigationURL(action, base);
  if (!url)
    throw new Error("Forms must use a same-origin HTTP URL");
  const seen = new Set;
  for (const [key, value] of entries) {
    if (typeof value !== "string")
      throw new Error("File uploads are outside the v0.1 form profile");
    if (!seen.has(key))
      url.searchParams.delete(key);
    seen.add(key);
    url.searchParams.append(key, value);
  }
  return url;
}
function message(form, kind, fallback) {
  const value = form.dataset["web" + kind[0].toUpperCase() + kind.slice(1)];
  return value === undefined ? fallback : value;
}
function formTarget(form, submitter, base) {
  const value = (name) => submitter?.getAttribute?.("form" + name) || form.getAttribute(name);
  return { action: new URL(value("action") || "", base).href, method: (value("method") || "get").toLowerCase() };
}
function withoutHash(url) {
  const copy = new URL(url);
  copy.hash = "";
  return String(copy);
}
function start({ widgets = {} } = {}) {
  const mounted = new WeakMap;
  const forms = new WeakMap;
  let navigation;
  let stopped = false;
  let shown = withoutHash(location.href);
  const entry = document.documentElement.dataset.webEntry || document.querySelector('script[type="module"][src]')?.src;
  const nodes = (root, selector) => [
    ...root instanceof Element && root.matches(selector) ? [root] : [],
    ...root.querySelectorAll(selector)
  ];
  const feeds = new Map;
  let refreshing = null, again = false;
  function follow() {
    const urls = new Set(stopped ? [] : nodes(document, "[data-web-live]").map((element) => element.dataset.webLive));
    for (const [url, feed] of feeds)
      if (!urls.has(url)) {
        feed.close();
        feeds.delete(url);
      }
    for (const url of urls)
      if (!feeds.has(url))
        feeds.set(url, subscribe(url, { events: { change: { validate: () => true, receive: refresh } }, onReset: refresh }));
  }
  async function refresh() {
    again = true;
    if (refreshing)
      return;
    const controller = refreshing = new AbortController;
    try {
      while (again && !stopped) {
        again = false;
        const at = withoutHash(location.href);
        const response = await fetch(at, { signal: controller.signal, headers: { Accept: "text/html" } });
        if (!response.ok || response.redirected || !response.headers.get("content-type")?.includes("text/html"))
          return;
        const page = new DOMParser().parseFromString(await response.text(), "text/html");
        if (withoutHash(location.href) !== at) {
          again = true;
          continue;
        }
        for (const element of nodes(document, "[data-web-live]")) {
          const next = element.id && page.getElementById(element.id);
          if (!next || next.innerHTML === element.innerHTML)
            continue;
          unmount(element);
          element.replaceChildren(...next.childNodes);
          await mount(element);
        }
      }
    } catch (error) {
      if (error.name !== "AbortError")
        console.error("Live update failed", error);
    } finally {
      refreshing = null;
    }
  }
  async function mount(root) {
    follow();
    await Promise.all(nodes(root, "[data-web-widget]").map(async (element) => {
      if (mounted.has(element))
        return;
      const load = widgets[element.dataset.webWidget];
      if (!load)
        return;
      const instance = { dispose: null };
      mounted.set(element, instance);
      const waiting = lazy(element);
      if (waiting) {
        waiting.then(() => {
          if (stopped || !element.isConnected || mounted.get(element) !== instance)
            return;
          instance.dispose = null;
          return activate(element, instance, load);
        });
        return;
      }
      await activate(element, instance, load);
    }));
  }
  async function activate(element, instance, load) {
    try {
      const module = await load();
      if (stopped || !element.isConnected || mounted.get(element) !== instance)
        return;
      const key = element.dataset.webKey || element.id || location.pathname + ":" + element.dataset.webWidget + ":" + nodes(document, "[data-web-widget]").indexOf(element);
      const props = element.dataset.webProps ? JSON.parse(element.dataset.webProps) : {};
      const cleanups = [];
      instance.dispose = () => {
        for (const fn of cleanups)
          fn();
      };
      const context = { props, state: (name, initial) => state(key + ":" + name, initial), action: (url, options) => createAction(url, options), cleanup: (fn) => cleanups.push(fn), subscribe: (url, options) => {
        const subscription = subscribe(url, options);
        cleanups.push(() => subscription.close());
        return subscription;
      } };
      const cleanup = module.mount(element, context);
      instance.dispose = () => {
        if (typeof cleanup === "function")
          cleanup();
        for (const fn of cleanups)
          fn();
      };
      element.dataset.webReady = "true";
    } catch (error) {
      instance.dispose?.();
      mounted.delete(element);
      element.dataset.webError = "true";
      console.error("NeoKit widget failed", error);
    }
  }
  function unmount(root) {
    for (const element of nodes(root, "[data-web-widget]")) {
      mounted.get(element)?.dispose?.();
      mounted.delete(element);
    }
    for (const form of nodes(root, "form[data-web-form]"))
      forms.get(form)?.abort();
  }
  function markNavigation() {
    const current = location.pathname.replace(/\/$/, "") || "/";
    for (const link of document.querySelectorAll("nav a[data-web-link]")) {
      const path = new URL(link.href).pathname.replace(/\/$/, "") || "/";
      const match = link.dataset.webMatch;
      const prefix = match === "prefix" ? path : match?.startsWith("/") ? match.replace(/\/$/, "") : null;
      const active = path === current || prefix !== null && prefix !== "" && (current === prefix || current.startsWith(prefix + "/"));
      if (active)
        link.setAttribute("aria-current", "page");
      else
        link.removeAttribute("aria-current");
    }
  }
  function scrollToHash(url) {
    let id = url.hash.slice(1);
    try {
      id = decodeURIComponent(id);
    } catch {}
    const target = id && (document.getElementById(id) || document.getElementsByName(id)[0]);
    if (target) {
      target.scrollIntoView();
      return true;
    }
    return false;
  }
  function lazy(element) {
    const mode = element.dataset.webLoad;
    if (mode === "visible" && typeof IntersectionObserver === "function") {
      return new Promise((resolve) => {
        const observer = new IntersectionObserver((entries) => {
          if (entries.some((entry2) => entry2.isIntersecting)) {
            observer.disconnect();
            resolve();
          }
        }, { rootMargin: "200px" });
        observer.observe(element);
        mounted.get(element).dispose = () => observer.disconnect();
      });
    }
    if (mode === "idle") {
      return new Promise((resolve) => typeof requestIdleCallback === "function" ? requestIdleCallback(() => resolve(), { timeout: 2000 }) : setTimeout(resolve, 200));
    }
    return null;
  }
  async function navigate(url, history = true) {
    navigation?.abort();
    const controller = new AbortController;
    navigation = controller;
    document.documentElement.dataset.webNavigating = "true";
    try {
      const cached = prefetched.get(withoutHash(url));
      const fresh = cached && cached.text !== null && cached.expires > Date.now();
      const response = fresh ? new Response(cached.text, { headers: { "content-type": "text/html" } }) : await fetch(url, { signal: controller.signal, headers: { Accept: "text/html" } });
      if (!response.ok || !response.headers.get("content-type")?.includes("text/html"))
        throw new Error("Full navigation required");
      if (!fresh && response.redirected && response.url) {
        const final = navigationURL(response.url, location.href);
        if (!final)
          throw new Error("Cross-origin redirect");
        if (!final.hash)
          final.hash = url.hash;
        url = final;
      }
      const page = new DOMParser().parseFromString(await response.text(), "text/html");
      if (page.documentElement.hasAttribute("data-web-streaming"))
        throw new Error("Streaming document requires full navigation");
      const next = page.querySelector("#web-page");
      const current = document.querySelector("#web-page");
      const nextEntry = page.querySelector('script[type="module"][src]')?.getAttribute("src");
      if (!next || !current || nextEntry && new URL(nextEntry, url).href !== entry)
        throw new Error("Different application build");
      if (controller.signal.aborted)
        return;
      const oldWidgets = nodes(current, "[data-web-widget]");
      const oldForms = nodes(current, "form[data-web-form]");
      const swap = () => {
        replaceContent(current, next);
        syncMetadata(document, page);
        document.title = page.title;
        document.body.dataset.renderMode = page.body.dataset.renderMode || "";
        for (const element of document.querySelectorAll("[data-web-sync]")) {
          if (current.contains(element))
            continue;
          const source = [...page.querySelectorAll("[data-web-sync]")].find((node) => node.dataset.webSync === element.dataset.webSync);
          if (source)
            element.textContent = source.textContent;
        }
      };
      if (document.documentElement.hasAttribute("data-web-transitions") && typeof document.startViewTransition === "function") {
        await document.startViewTransition(swap).updateCallbackDone;
      } else
        swap();
      for (const element of oldWidgets)
        if (!element.isConnected) {
          mounted.get(element)?.dispose?.();
          mounted.delete(element);
        }
      for (const form of oldForms)
        if (!form.isConnected)
          forms.get(form)?.abort();
      if (history) {
        window.history.replaceState({ ...window.history.state, webScroll: [scrollX, scrollY] }, "", location.href);
        window.history.pushState({}, "", url);
      }
      shown = withoutHash(url);
      markNavigation();
      await mount(current);
      if (controller.signal.aborted)
        return;
      current.focus({ preventScroll: true });
      const saved = history ? undefined : window.history.state?.webScroll;
      if (saved || !url.hash || !scrollToHash(url))
        window.scrollTo(...saved || [0, 0]);
      document.dispatchEvent(new CustomEvent("web:navigated", { detail: { url: String(url) } }));
    } catch (error) {
      if (error.name === "AbortError")
        return;
      if (history)
        location.assign(url);
      else
        location.reload();
    } finally {
      if (navigation === controller)
        delete document.documentElement.dataset.webNavigating;
    }
  }
  function onClick(event) {
    const link = event.target.closest?.("a[data-web-link]");
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.hasAttribute("download") || link.target)
      return;
    const url = navigationURL(link.href, location.href);
    if (!url || url.hash && url.pathname === location.pathname && url.search === location.search)
      return;
    event.preventDefault();
    navigate(url);
  }
  async function onSubmit(event) {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || !form.matches("[data-web-form]"))
      return;
    const selector = form.dataset.webTarget || "";
    let sent;
    try {
      sent = formTarget(form, event.submitter, location.href);
    } catch {
      return;
    }
    if (sent.method !== "get") {
      if (sent.method !== "post" || !navigationURL(sent.action, location.href))
        return;
      event.preventDefault();
      if (forms.has(form))
        return;
      const controller2 = new AbortController;
      forms.set(form, controller2);
      form.setAttribute("aria-busy", "true");
      const status2 = form.querySelector("[data-web-status]");
      const say = (kind, fallback) => {
        if (status2)
          status2.textContent = message(form, kind, fallback);
      };
      say("pending", "Saving…");
      try {
        const entries = new FormData(form, event.submitter);
        const files = [...entries.values()].some((value) => typeof value !== "string");
        const response = await fetch(sent.action, { method: "POST", body: files ? entries : new URLSearchParams(entries), credentials: "same-origin", signal: controller2.signal });
        if (!response.ok) {
          const plain = response.headers.get("content-type")?.startsWith("text/plain");
          const text = plain ? (await response.text()).trim() : "";
          throw Object.assign(new Error(text), { shown: plain && text.length > 0 && text.length <= 200 });
        }
        document.dispatchEvent(new CustomEvent("web:mutation"));
        if (response.redirected)
          await navigate(new URL(response.url));
        else
          say("success", "Saved.");
      } catch (error) {
        if (error.name !== "AbortError" && status2)
          status2.textContent = error.shown ? error.message : message(form, "failure", "Something went wrong. Please try again.");
      } finally {
        forms.delete(form);
        form.removeAttribute("aria-busy");
      }
      return;
    }
    if (!/^#[A-Za-z][\w-]*$/.test(selector))
      return;
    const target = document.querySelector(selector);
    if (!target)
      return;
    let url;
    try {
      url = formURL(sent.action, new FormData(form, event.submitter).entries(), location.href);
    } catch {
      return;
    }
    event.preventDefault();
    forms.get(form)?.abort();
    const controller = new AbortController;
    forms.set(form, controller);
    form.setAttribute("aria-busy", "true");
    const status = form.querySelector("[data-web-status]");
    if (status)
      status.textContent = message(form, "pending", "Loading…");
    try {
      const response = await fetch(url, { signal: controller.signal, headers: { "X-Web-Fragment": "1", Accept: "text/html" } });
      if (!response.ok || !response.headers.get("content-type")?.includes("text/html"))
        throw new Error("The server could not render this response.");
      const template = document.createElement("template");
      template.innerHTML = await response.text();
      if (!safeFragment(template.content))
        throw new Error("Unexpected executable fragment.");
      if (controller.signal.aborted || forms.get(form) !== controller || !target.isConnected)
        return;
      unmount(target);
      target.replaceChildren(template.content);
      await mount(target);
      if (status)
        status.textContent = message(form, "success", "");
      document.dispatchEvent(new CustomEvent("web:updated", { detail: { target } }));
    } catch (error) {
      if (error.name !== "AbortError" && status)
        status.textContent = message(form, "failure", "Something went wrong. Please try again.");
    } finally {
      if (forms.get(form) === controller)
        form.removeAttribute("aria-busy");
    }
  }
  const prefetched = new Map;
  const prefetchControllers = new Set;
  async function prefetch(link) {
    const url = navigationURL(link.href, location.href);
    if (!url || link.hasAttribute("data-web-no-prefetch"))
      return;
    const key = withoutHash(url);
    const known = prefetched.get(key);
    if (known && (known.text === null && !known.settled || known.expires > Date.now()))
      return;
    if (prefetched.size >= 20)
      prefetched.delete(prefetched.keys().next().value);
    const entry2 = { text: null, settled: false, expires: Date.now() + 30000 };
    prefetched.set(key, entry2);
    const controller = new AbortController;
    prefetchControllers.add(controller);
    try {
      const response = await fetch(url, { signal: controller.signal, credentials: "same-origin", headers: { Accept: "text/html" } });
      const control = response.headers.get("cache-control") || "";
      const age = Number(/max-age=(\d+)/.exec(control)?.[1] || 0);
      if (response.ok && !response.redirected && /(^|,)\s*public\b/.test(control) && age > 0 && response.headers.get("content-type")?.includes("text/html")) {
        entry2.text = await response.text();
        entry2.expires = Date.now() + Math.min(age * 1000, 30000);
      } else
        entry2.expires = Date.now() + 1e4;
    } catch {
      prefetched.delete(key);
    } finally {
      entry2.settled = true;
      prefetchControllers.delete(controller);
    }
  }
  const onHover = (event) => {
    const link = event.target.closest?.("a[data-web-link][data-web-prefetch]");
    if (link)
      prefetch(link);
  };
  const invalidate = () => prefetched.clear();
  document.addEventListener("pointerover", onHover);
  document.addEventListener("web:mutation", invalidate);
  const onPop = () => {
    if (withoutHash(location.href) !== shown)
      navigate(new URL(location.href), false);
    else
      navigation?.abort();
  };
  document.addEventListener("click", onClick);
  document.addEventListener("submit", onSubmit);
  window.addEventListener("popstate", onPop);
  const stopStreaming = document.documentElement.hasAttribute("data-web-streaming") || document.querySelector("[data-web-stream]") ? startStreaming({ beforeReplace: unmount, afterReplace: (target) => mount(target) }) : () => {};
  markNavigation();
  mount(document);
  const dispose = () => {
    stopped = true;
    refreshing?.abort();
    follow();
    navigation?.abort();
    for (const controller of prefetchControllers)
      controller.abort();
    stopStreaming();
    document.removeEventListener("pointerover", onHover);
    document.removeEventListener("web:mutation", invalidate);
    unmount(document);
    document.removeEventListener("click", onClick);
    document.removeEventListener("submit", onSubmit);
    window.removeEventListener("popstate", onPop);
  };
  globalThis.__NEOKIT_DISPOSE__ = dispose;
  return dispose;
}

// client/index.js
start();

//# debugId=076A9A4D520B2CFF64756E2164756E21
//# sourceMappingURL=client.js.map
