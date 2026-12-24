# Umami Website Analytics

Adds Umami's script to every public page. Paste the tracking code Umami gives
you (the whole `<script>` line) in the plugin's settings. For replays and
heatmaps, turn them on in Umami and paste the recorder code too. The steps are
behind the ⓘ in the settings, on Instatic `1.0.0-fedier.11` or newer.

- Only the script address and website ID are taken from what is pasted. Other
  code in it never reaches a page.
- The recorder records what visitors see and do on the page; Umami masks what
  they type. It does nothing without the tracking code.
- Works with Umami Cloud and Umami servers at `umami-<name>.oursolution.id`. For
  another server, add its host in `hosts.ts`, raise the version and build again: a site
  only loads scripts from hosts named in the plugin's ZIP.
- A code that is not accepted is ignored, and the reason is in the server log.
- Changed in the admin, it reaches the pages with the next publish. Changed
  through the Manager API, it is live at once.
- Members-only pages are not counted.

Build: `bun run instatic-plugin build examples/plugins/umami` (needs the `zip`
command), which writes `umami.plugin.zip`.
