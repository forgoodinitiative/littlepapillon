# Little Papillon Childcare website

Plain HTML/CSS/JS. No build step, no framework, nothing to update.

```
index.html       Home
about.html       About Us
offerings.html   Our Offerings
programs.html    Programs (photo slideshows)
contact.html     Contact + form
assets/          style.css, main.js
images/          logo, photos (home/, programs/)
admin/           photo admin page (admin.littlepapillon.ca)
netlify/         serverless function behind the photo admin
_redirects       old Wix URLs (/about-us etc.) + admin subdomain
_headers         keeps the admin page out of Google
serve.py         local preview only
```

## Preview locally
    python3 serve.py        # then open http://localhost:5173

## Contact form (EmailJS)
The form sends through EmailJS, so it works on any host.
1. At emailjs.com: add an Email Service (Gmail, littlepapillonca@gmail.com) and an Email Template.
2. In the template use `{{name}}`, `{{child_age}}`, `{{email}}`, `{{phone}}`, `{{message}}`.
   Set "Reply To" to `{{email}}` so replies go straight to the parent.
3. Paste the public key, service ID and template ID into `EMAILJS` at the bottom of assets/main.js.
4. Under Account > Security, restrict requests to littlepapillon.ca.

## Deploy for free (Netlify, Cloudflare Pages or GitHub Pages)
1. Sign up at netlify.com, then choose "Add new site" > "Deploy manually" and drag this folder in.
2. Domain: Domain management > Add a domain > littlepapillon.ca. Follow the DNS steps.
   Move the domain off Wix first, or point its DNS at Netlify, *before* you cancel the Wix plan.

## Photo admin (admin.littlepapillon.ca)
The owner can replace, reorder, add and remove photos herself. Each Save becomes one commit
on `main` (author: the token owner), and Netlify redeploys in about a minute. Undo a mistake by
reverting that commit. Because the site gets commits from the admin, run `git pull` before editing locally.

One-time setup:
1. GitHub > Settings > Developer settings > Fine-grained tokens: give it access to this repo only, with
   **Contents: Read and write** permission. Set a long expiry and note when it runs out.
2. Netlify > Site configuration > Environment variables: add `ADMIN_PASSWORD` and `GITHUB_TOKEN`
   (scope: Functions). Redeploy after adding them.
3. Netlify > Domain management > Add domain alias `admin.littlepapillon.ca` (DNS + HTTPS are automatic
   if the DNS is on Netlify). `littlepapillon.ca/admin/` works too.

How it works: photo lists in the HTML sit between `<!-- photos:NAME -->` markers; don't remove them.
To make another photo spot editable, wrap it in markers and add it to `GROUPS` in
netlify/functions/photos.mjs. To try the admin locally, use `netlify dev` (serve.py can't run the function).

## Editing
- Photos: use the admin above.
- Text: open the .html file and edit the words between the tags.
- Colours live at the top of assets/style.css.
