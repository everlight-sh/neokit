# @NAME@

A small web application in Neo: a sign-in page, notes stored in the built-in
database, and a page that updates itself in every open browser.

    neo dev      run it at http://127.0.0.1:8094 and rebuild on every change
    neo build    make one server program in .neokit/build/server

| File | What it does |
|---|---|
| `app/page.*` | the notes page: its data, its settings and its HTML |
| `app/login/`, `app/logout/` | signing in and out, and creating an account |
| `app/notes/` | adds and removes notes |
| `app/live/` | tells open pages that the notes changed |
| `app/store.neo` | everything that is saved: accounts and notes |
| `app/hooks.neo` | runs once when the server starts |
| `public/site.css` | the styles |

Everything the application saves is in `data/`: the database and the key that
signs sessions. Keep that folder private and back it up with
`neo db backup data/db FILE`.

Behind an HTTPS address, start the server with `NEO_WEB_ORIGIN` set to it, for
example `NEO_WEB_ORIGIN=https://notes.example.com ./server 8094`.
