# MyRecipes

A self-hosted recipe app you can install on your phone (PWA), in English and Czech. It scales
ingredients, counts calories, plans meals and keeps a shopping list your household can share.

## Run it

You need Docker.

1. Copy `.env.example` to `.env` and set `POSTGRES_PASSWORD`. Add a USDA key if you want basic-food search.
2. Start the app: `docker compose up -d --build`
3. Open <http://localhost:8080> in Chrome, Edge or Firefox and create your account **straight away**,
   before making the app available to other devices. The first account doesn't need an invite.
   After that, create a household in Settings and invite people from there.

The sign-in cookie only works over HTTPS. Chrome, Edge and Firefox also accept it on `localhost`, but
Safari may not.

### Use it on your phone

Installing the app, using it offline and using the camera later all need HTTPS.

- **Tailscale (private, recommended for home use):** install it on the computer and phones, then run
  `tailscale serve --bg 8080` on the computer. The app is available only to devices on your Tailscale
  network.
- **Your own domain (public):** point the domain at your server, open ports 80 and 443, and set `DOMAIN`
  in `.env`. Then run `docker compose --profile domain up -d --build`. Caddy gets the HTTPS certificate.

Open the HTTPS address on the phone and choose **Install app** or **Add to Home Screen**. If sign-in
returns "This request isn't allowed", your proxy is changing the `Host` header. Add
`APP_ORIGIN: https://your-address` to the app's environment in `compose.yml`.

### Run it on a Synology NAS

Needs DSM 7.2 with **Container Manager** installed from Package Center.

1. **Turn on SSH:** Control Panel → Terminal & SNMP → *Enable SSH service*. Use an account in the
   administrators group.
2. **Publish the app:** push to `main` on GitHub. The *Test and publish* workflow runs the tests,
   then publishes the app's image to GitHub's container registry. After the first run, open the
   repository's **Packages** → `myrecipes` → *Package settings* and make it **Public**, so the NAS
   can download it without a password.
3. **Install it on the NAS**, once, from this folder on your PC:

   ```powershell
   .\scripts\deploy-nas.ps1 -Target youradmin@your-nas-ip -Port 22
   ```

   Use the SSH port you set in DSM; `-Port` can be left out if it's 22. SSH asks for the account's
   password, then `sudo` asks again. The app goes to `/volume2/Apps/MyRecipes`. On the first run
   the script creates `.env` there with a random database password; edit that file on the NAS
   later to add `USDA_API_KEY`.

   **From then on, every push to `main` updates the app by itself**: once the workflow has
   published the new image, the NAS installs it within 5 minutes and your data stays. Run the
   script again only when `compose.yml` changes. The `updater` container that does this can
   control Docker on the NAS, like Container Manager itself.
4. **Hostname and certificate:** Control Panel → External Access → DDNS → *Add* a Synology DDNS
   name, such as `yourname.synology.me`. Then Control Panel → Security → Certificate → *Add* →
   *Get a certificate from Let's Encrypt* for `recipes.yourname.synology.me`.
5. **Reverse proxy:** Control Panel → Login Portal → Advanced → Reverse Proxy → *Create*:
   - Source: HTTPS, hostname `recipes.yourname.synology.me`, port 443
   - Destination: HTTP, `localhost`, port 8080
   - Then, in Security → Certificate → *Settings*, pick the new certificate for that entry.
6. **From outside your home** (optional): forward port 443 on your router to the NAS.
   At home, without it, the address only works if your router supports NAT loopback.
7. Open `https://recipes.yourname.synology.me` and create your account straight away.

If sign-in says "This request isn't allowed", set `APP_ORIGIN=https://recipes.yourname.synology.me`
in the NAS's `.env` and run the deploy script again. Back up and reset passwords on the NAS as below, after
`cd /volume2/Apps/MyRecipes`, with `sudo` in front of each `docker compose` command.

### Back up and restore

Create a backup in `backups/`, then copy it to another device:

    docker compose exec db pg_dump -U recipes -d recipes -Fc -f /backups/recipes.dump

Restoring **replaces the current data**:

    docker compose stop app
    docker compose exec db pg_restore -U recipes -d recipes --clean --if-exists /backups/recipes.dump
    docker compose start app

`docker compose down` keeps your data. `docker compose down -v` **deletes it**.

### Forgotten password

    docker compose exec app node server/src/resetPassword.ts someone@example.com

### Recipes from YouTube videos

First, in the app's Settings, under **Import key**, create a key. Then add these lines to `.env` in
this folder on the computer where you run Claude Code, with your app's address:

    IMPORT_URL=https://recipes.example.com
    IMPORT_KEY=mr_…

Then, in Claude Code, opened in this folder, type:

    /youtube-recipe https://www.youtube.com/watch?v=… [cs|en]

Several links in one command are imported one after another. Claude reads the video's description and, when the recipe isn't there, the video's transcript in
the browser pane. It then writes the recipe and saves it, with the thumbnail as its photo. The
optional `cs` or `en` sets the recipe's language. Amounts Claude had to estimate are marked
"estimated". Videos with neither a recipe in the description nor captions can't be imported.

**From your phone**, use a Claude Code cloud session instead. In the cloud environment's settings,
add the same two lines as environment variables, and allow network access to your app's address
and to YouTube. A cloud session has no browser pane, so it can only import videos whose description
has the recipe.

The saving step works on its own too. It takes a JSON file whose ingredients are lines of text;
the file format is described at the top of `server/src/recipeImport.ts`:

    node --env-file-if-exists=.env scripts/import.ts --dry-run < recipe.json

## Change it

| What | Where |
| --- | --- |
| Colours, light and dark (Mealie's palette) | `web/src/theme.css` (install-screen colours: `web/vite.config.ts`) |
| Texts | `web/src/locales/*.json` |
| Add a language | Add a locale file, then list it in `web/src/settings.ts`, `useFormat` in `web/src/ui.tsx` and the tests |
| Categories | `CATEGORIES` in `shared/src/types.ts`, plus their names in the locale files |
| Units and approximate densities | `shared/src/units.ts`, `shared/src/density.ts` |
| Food databases | `server/src/foodSearch.ts` |
| Database structure | Add a new numbered file to `server/migrations/`. Never edit one that has already run |

## How calories work

Each ingredient is linked to a saved food with values per 100 g or 100 ml. Converting between ml and g
needs the weight of 1 ml, and counting pieces needs the weight of one piece. If something is missing,
the recipe is marked as incomplete and the meal planner won't use it. Nothing is guessed silently.

MyFitnessPal isn't connected: third-party sources report that its API is closed to new developers. You
can look up a food there and type in its values. If you get API access, add it in `foodSearch.ts`.

## Photos

Each recipe can have one photo: JPEG, PNG or WebP, up to 15 MB. The server saves it as WebP in a large and
a small size, and removes hidden data such as the location. Photos are stored in Postgres, so the backup
above includes them. Only people who can see a recipe can open its photo. Photos you've already viewed
are saved for offline use until you sign out, or until they're cleared to make room. To change the size
or quality, edit `server/src/images.ts`; this affects only new uploads.

## Camera scan: what I have at home

Under **Filters**, **Take a photo of what I have** opens the phone's camera (or picks a photo on a computer).
A vision model looks at the photo with the ingredient names from your recipes, and the names it finds are
added to **I have at home**, where you can remove wrong ones or type missed ones. `rankByPantry` in
`shared/src/search.ts` then ranks the recipes. You can leave the app while it works: the result shows up
as a notification when you come back. Photos are not stored.

Turn it on with one of these in `.env`, then restart (on the NAS, `sudo docker compose up -d`):

- **Gemini, free tier (quick):** get a key at https://aistudio.google.com/apikey, without adding billing,
  and set `GEMINI_API_KEY`. A scan takes seconds. The free tier has a daily limit, and Google may use what
  is sent to it to improve its products.
- **Your own hardware (private):** run [Ollama](https://ollama.com) and set `OLLAMA_URL`. For Ollama
  beside the app, add `scan` to `COMPOSE_PROFILES` and set `OLLAMA_URL=http://ollama:11434`; the app
  downloads the model, about 2 GB, when it starts. It needs a processor with AVX2. On a Synology
  DS920+ a photo takes over 30 minutes, so point `OLLAMA_URL` at a faster computer instead.

The code is in `server/src/pantryScan.ts`.

## Develop

You need Node 24 and Docker. Copy `.env.dev.example` to `.env.dev`, then run:

    npm install
    npm run db
    npm run dev:server
    npm run dev:web

Run the last two in separate terminals, then open <http://localhost:5173>. To check everything, run
`npm run typecheck`, `npm test` and `npm run build`. The tests erase and recreate only the
`recipes_test` database.
