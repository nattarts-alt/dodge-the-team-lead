# Dodge the Team Lead

An office-themed Minesweeper clone. Avoid the Team Leads, clear the floor, and climb the shared leaderboard.

## Local development

Just open `index.html` in a browser, or serve the folder with any static file server.

## Configuration

Copy `config.example.js` to `config.js` and fill in your Supabase project's URL and anon key to enable
the shared leaderboard. Leave both blank to run with a local-only (per-browser) leaderboard.

Run `supabase_schema.sql` once in your Supabase project's SQL editor to create the `leaderboard` table.
