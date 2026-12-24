# Brizzle Creative Portfolio

Static portfolio site for Ibrahim Idris (Brizzle Creative), hosted free on Cloudflare Pages, edited via Sveltia CMS at `/admin`.

- `index.html` — the site (design + playback). Content loads from `content.json`.
- `content.json` — all editable text, photo, contact details and the 19 work items.
- `admin/` — Sveltia CMS editor. **Before first use:** in `admin/config.yml`, replace `YOUR-GITHUB-USERNAME` with the repo owner's GitHub username.
- `videos/`, `posters/`, `photo.jpg` — current media. New editor uploads land in `media/`.
- Each video file must stay under 25 MiB (Cloudflare Pages + GitHub browser limits).

Deploy: Cloudflare Pages → Connect to Git → this repo, branch `main`, no build command, output directory `/`. Project name `brizzlecreative` gives brizzlecreative.pages.dev.
