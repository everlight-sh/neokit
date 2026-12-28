// The application `neo init --web` creates: made, built and used through the
// installed web and db extensions, as a new user gets it. Needs the db
// repository beside this one and a Neo with extensions.
import { test, expect } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { ROOT, request, run, running, withTemporary } from "../lib";

const DB = [join(dirname(ROOT), "db"), join(dirname(ROOT), "zetadb")].find(path => existsSync(join(path, "src/command.neo")));
const form = (fields: Record<string, string>) => new URLSearchParams(fields).toString();

test.skipIf(!DB)("the starter: create, build without Bun, sign in, notes, live updates, restart", async () => {
  await withTemporary("neo-starter-", async home => {
    const catalog = [["web", ROOT], ["db", DB!]].map(([name, path]) => run(["neo", "pkg", "bundle", join(home, name)], { cwd: path })).join("\n");
    await Bun.write(join(home, "catalog.toml"), catalog.split("\n").filter(line => !line.startsWith("{")).join("\n"));
    const env = { NEO_CATALOG: join(home, "catalog.toml"), NEO_EXTENSIONS: join(home, "extensions"), NEOKIT_ROOT: "",
      // No bun on the path: the starter must not need it.
      PATH: process.env.PATH!.split(":").filter(place => !existsSync(join(place, "bun")) || existsSync(join(place, "neo"))).join(":") };
    const project = join(home, "My Notes");
    run(["neo", "init", "--web", project], { cwd: home, env });
    expect(readFileSync(join(project, "neo.toml"), "utf8")).toContain('name = "my-notes"');
    expect(readFileSync(join(project, "neo.lock"), "utf8")).not.toContain(home);
    run(["neo", "build"], { cwd: project, env });
    const data = join(home, "data");
    const server = { env: { NEO_WEB_DATA_DIR: data } };
    let cookie = "";
    await running(join(project, ".web/build/server"), server, async ({ port }) => {
      const origin = { Origin: `http://127.0.0.1:${port}`, "Content-Type": "application/x-www-form-urlencoded" };
      const post = (path: string, fields: Record<string, string>, headers: Record<string, string> = {}) =>
        request(port, path, { method: "POST", body: form(fields), headers: { ...origin, ...headers } });
      expect((await request(port, "/")).header("Location")).toBe("/login");
      expect((await request(port, "/live")).status).toBe(401);
      expect(statSync(join(data, "session.key")).mode & 0o777).toBe(0o600);
      const account = { name: "ana", password: "long enough" };
      expect((await post("/login/check", { ...account, action: "create" }, { Origin: "http://elsewhere.test" })).status).toBe(403);
      expect((await post("/login/check", { ...account, action: "enter" })).header("Location")).toBe("/login?problem=wrong");
      const created = await post("/login/check", { ...account, action: "create" });
      expect([created.status, created.header("Location")]).toEqual([303, "/"]);
      cookie = created.header("Set-Cookie")!.split(";")[0];
      expect((await post("/login/check", { ...account, action: "create" })).header("Location")).toBe("/login?problem=taken");
      const csrf = /name="_csrf" value="([^"]+)"/.exec((await request(port, "/", { headers: { Cookie: cookie } })).text)![1];
      expect((await post("/notes", { action: "add", text: "x" }, { Cookie: cookie })).status).toBe(403);
      for (const text of ["first", "<b>second</b>"]) {
        expect((await post("/notes", { action: "add", text, _csrf: csrf }, { Cookie: cookie })).status).toBe(303);
        await Bun.sleep(3); // notes are in the order of their milliseconds
      }
      expect((await post("/notes", { action: "add", text: " ", _csrf: csrf }, { Cookie: cookie })).status).toBe(422);
      const page = (await request(port, "/", { headers: { Cookie: cookie } })).text;
      expect(page.indexOf("&lt;b&gt;second&lt;/b&gt;")).toBeGreaterThan(0);
      expect(page.indexOf("first")).toBeGreaterThan(page.indexOf("second"));
    });
    // Everything is still there after a restart, and signing out ends the session.
    await running(join(project, ".web/build/server"), server, async ({ port }) => {
      const text = (await request(port, "/", { headers: { Cookie: cookie } })).text;
      expect(text).toContain("first");
      const _csrf = /name="_csrf" value="([^"]+)"/.exec(text)![1];
      // Every worker remembers this cookie and these notes after enough requests.
      const everywhere = async (Cookie: string) => Promise.all(Array.from({ length: 48 }, () => request(port, "/", { headers: { Cookie } })));
      const headers = { Cookie: cookie, Origin: `http://127.0.0.1:${port}`, "Content-Type": "application/x-www-form-urlencoded" };
      for (let i = 0; i < 5; i++) {
        for (const page of await everywhere(cookie)) expect(page.text).toContain("<span>ana</span>");
        expect((await request(port, "/notes", { method: "POST", body: form({ action: "add", text: `new ${i}`, _csrf }), headers })).status).toBe(303);
        for (const page of await everywhere(cookie)) expect(page.text).toContain(`<p>new ${i}<`);
      }
      // A remembered cookie does not let one that differs in any part in.
      const [name, value] = cookie.split("="), parts = value.split(".");
      const other = (at: number) => parts.map((part, i) => i === at ? (part[0] === "A" ? "B" : "A") + part.slice(1) : part).join(".");
      const changed = [...parts.keys()].map(other).concat(value.slice(0, -1), value + "A", parts.slice(0, -1).join("."), value + "; " + name + "=" + value,
        [parts[0], parts[1], parts[2], parts[3], String(Number(parts[4]) + 1), parts[5]].join("."));
      for (const token of changed) for (const page of (await everywhere(`${name}=${token}`)).slice(0, 48)) expect([token, page.header("Location")]).toEqual([token, "/login"]);
      expect((await request(port, "/", { headers: { Cookie: cookie } })).text).toContain("<span>ana</span>");
      const out = await request(port, "/logout", { method: "POST", body: form({ _csrf }), headers: { Cookie: cookie, Origin: `http://127.0.0.1:${port}`, "Content-Type": "application/x-www-form-urlencoded" } });
      expect(out.header("Location")).toBe("/login");
      for (const page of await everywhere(cookie)) expect(page.header("Location")).toBe("/login");
    });
    run(["neo", "db", "verify", join(data, "db")], { cwd: project, env });
    expect(run(["neo", "db", "show", join(data, "db"), "notes"], { cwd: project, env })).toContain('"first"');
  });
}, 300000);
