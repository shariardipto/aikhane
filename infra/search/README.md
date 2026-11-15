# AiKhane web search servers

Web search in the chat (the **+** menu → **Web search**) asks, in this order:

1. **Your search server**: SearXNG on your VPS (`vps/`).
2. **Hugging Face backup**: a small search app on a free Hugging Face Space (`huggingface/`).
3. **Wikipedia**: free, no key.

The first one that answers wins. No paid search API is involved. SearXNG is free, open-source software that
asks several search engines at once (Google, Bing, Brave, DuckDuckGo, Mojeek, Wikipedia) and returns the
results to AiKhane. The Hugging Face backup is lighter: it uses ddgs, a free library that asks fewer
engines, so its results are thinner. That's why it's only the backup.

Every server answers only AiKhane: each has its own secret key, sent in the `X-AiKhane-Key` header.
Anything without the key gets a plain 404.

If a server stops answering, searches go to the next one at once. AiKhane leaves the failed server alone for
2 minutes and then tries it again. It also checks every server every 5 minutes, which keeps the free ones
awake. The admin's **Chat tools** page shows whether each one is working. The dashboard raises an alert if
your server is down for more than 10 minutes: a warning while the backup works, critical when both are
down. **Request logs** show which source answered each search.

You can set up any of them. Each one you skip is simply left out of the order.

---

## 1. Your VPS

Needs: Linux and Docker with Compose. For HTTPS, either a web server you already run on ports 80/443
(nginx), or those ports free.

What it uses: about 150–300 MB of memory and almost no CPU when idle. It's capped at 1 CPU core and
512 MB, so it can never slow anything else on the VPS. It runs in the background, starts by itself when the
VPS restarts, and keeps only small logs. Your websites keep running as they are.

**a. Check who uses ports 80 and 443.**

```bash
sudo ss -tlnp | grep -E ':(80|443) '
```

- If it shows **nginx** (for example, nginx already serves your websites): follow these steps, but at step d
  use [With your existing nginx](#with-your-existing-nginx).
- If it prints nothing: the ports are free, and Caddy in this folder handles HTTPS. If a firewall is on, open
  them: `sudo ufw allow 80,443/tcp`.

**b. Copy the `vps` folder to the server**, for example:

```bash
scp -r infra/search/vps  user@YOUR_VPS_IP:~/aikhane-search
```

**c. Fill in the settings.**

```bash
cd ~/aikhane-search
cp .env.example .env
nano .env
```

| Setting | What to put |
|---|---|
| `SEARCH_HOST` | Your VPS IP with dashes, then `.sslip.io`. For IP `203.0.113.5` that's `203-0-113-5.sslip.io`. sslip.io is a free address that needs no DNS changes; the server gets a real HTTPS certificate for it automatically. |
| `SEARCH_KEY` | In the admin, go to **Chat tools** → **Your search server** → **Generate**, and copy the key here. |
| `SEARXNG_SECRET` | Any long random text: `openssl rand -hex 32` |
| `SEARXNG_CONTACT_URL` | Optional. A web page or `mailto:` address. Wikipedia asks automated clients for one; without it, SearXNG skips its Wikipedia engine (the others still work). |

**d. Start it.**

- **Ports 80/443 were free:**

  ```bash
  docker compose --profile caddy up -d
  docker compose logs -f caddy     # wait for "certificate obtained successfully", then Ctrl+C
  ```

- **nginx uses them:** `docker compose up -d` starts SearXNG only, then do
  [With your existing nginx](#with-your-existing-nginx) and come back to step e.

**e. Check it.** Replace the host and key with yours:

```bash
curl -s -H "X-AiKhane-Key: YOUR_KEY" "https://203-0-113-5.sslip.io/search?q=Dhaka&format=json" | head -c 300
curl -s -o /dev/null -w "%{http_code}\n" "https://203-0-113-5.sslip.io/search?q=Dhaka"   # without the key: 404
```

**f. Add it in the admin.** Go to **Chat tools** → **Your search server**:
1. **Address**: `https://203-0-113-5.sslip.io`
2. **Secret key**: the same key as in `.env`
3. **Save**, then **Test**.

**g. Monthly updates.** Search engines change their pages, and SearXNG releases fixes. Run `crontab -e` and
add (with Caddy, put `--profile caddy` after both `docker compose`):

```
0 4 1 * * cd ~/aikhane-search && docker compose pull -q && docker compose up -d
```

### With your existing nginx

nginx keeps serving your websites; it also passes search requests that carry the key to SearXNG
(which listens on `127.0.0.1:5171`, reachable only from the VPS itself). Nothing else changes.

1. **Check SearXNG answers on the VPS** (after `docker compose up -d`; give it 10 seconds to start):

   ```bash
   curl -s "http://127.0.0.1:5171/search?q=Dhaka&format=json" | head -c 200
   ```

   You should see JSON starting with `{"query": "Dhaka"`.

2. **Add the site file.** See where your nginx keeps sites with `ls /etc/nginx/sites-enabled`. On Ubuntu it
   usually exists; if it doesn't, use `/etc/nginx/conf.d/zz-aikhane-search.conf` below instead.

   ```bash
   sudo cp ~/aikhane-search/nginx-aikhane-search.conf /etc/nginx/sites-available/zz-aikhane-search
   sudo nano /etc/nginx/sites-available/zz-aikhane-search
   ```

   Replace `SEARCH_HOST_HERE` with your address (e.g. `66-29-152-66.sslip.io`) and `SEARCH_KEY_HERE` with
   the key (the same as `SEARCH_KEY` in `.env`). Then switch it on and check nginx accepts it before
   reloading, so your websites are never affected by a typo:

   ```bash
   sudo ln -s /etc/nginx/sites-available/zz-aikhane-search /etc/nginx/sites-enabled/zz-aikhane-search
   sudo nginx -t && sudo systemctl reload nginx
   ```

   If `nginx -t` reports an error, nothing was reloaded; fix the file and run it again. (The name starts
   with `zz-` so nginx reads it after your own sites: it then never becomes the default site for visitors
   who arrive by IP address or an unknown name.)

3. **Add HTTPS** with certbot (it's free and renews by itself; if it's missing:
   `sudo apt install -y certbot python3-certbot-nginx`):

   ```bash
   sudo certbot --nginx -d 66-29-152-66.sslip.io --redirect
   ```

   Use your own address. certbot adds the certificate to this site only, and reloads nginx.

4. Continue with step **e** above.

### Later, with Cloudflare access

You can switch to a Cloudflare Tunnel (`cloudflared`) on a subdomain such as `search.yourdomain.com`. Then
no ports are open on the VPS, and you add a Cloudflare WAF rule that blocks requests without the
`X-AiKhane-Key` header value. In the admin, only the address changes.

---

## 2. The Hugging Face backup

A small Python app (`huggingface/app.py`) on a free Hugging Face Space. It answers in the same format as
SearXNG, so AiKhane treats it like the other servers. Its results come from ddgs, which asks Wikipedia,
Yahoo, DuckDuckGo, Brave, Mojeek and Startpage. Some of these refuse requests from servers, so a search can
come back with only a few results, or none. AiKhane then moves on to Wikipedia.

**a. Make the key.** In the admin, go to **Chat tools** → **Hugging Face backup** → **Generate**, and copy the
key. Use a different key from your other servers.

**b. Create the Space.** On [huggingface.co](https://huggingface.co), choose **New Space** and set:

| Setting | What to put |
|---|---|
| **Space name** | Anything, e.g. `search` |
| **SDK** | Gradio, template **Blank** |
| **Hardware** | **ZeroGPU**. It's the only free choice on a free account: Gradio and Docker Spaces on CPU need a paid plan (PRO) to create. A free account can host up to 2 ZeroGPU Spaces if its email is verified and it's more than 30 days old. The app never uses the GPU, so the daily GPU allowance (5 minutes on a free account) isn't touched. |
| **Visibility** | **Public**. The key protects it: requests without it get a 404. A private Space would also need a Hugging Face token on every request, which AiKhane doesn't send. Anyone can see the Space's code, but not the key. |

**c. Add the key first.** In the Space, open **Settings** → **Variables and secrets** → **New secret**:
- Name: `SEARCH_KEY`
- Value: the key from step a

**d. Upload the three files** from `huggingface/`: `app.py`, `requirements.txt` and `README.md` (**Files** →
**Add file** → **Upload files**). Replace the Space's own README: ours tells Hugging Face which Gradio and
Python versions to use.

The Space builds and starts in a minute or two. When it shows **Running**, the page just says "Nothing to see
here." That's expected.

**e. Find the address.** Click **⋮** (top right) → **Embed this Space** → **Direct URL**. It looks like
`https://YOUR-USERNAME-SEARCH.hf.space`.

**f. Check it:**

```bash
curl -s -H "X-AiKhane-Key: YOUR_KEY" "https://YOUR-USERNAME-SEARCH.hf.space/search?q=Dhaka&format=json" | head -c 300
curl -s -o /dev/null -w "%{http_code}\n" "https://YOUR-USERNAME-SEARCH.hf.space/search?q=Dhaka"   # without the key: 404
```

**g. Add it in the admin.** Go to **Chat tools** → **Hugging Face backup**, enter the address (the key is
already filled in from step a), then **Save** and **Test**.

**Good to know:**
- Free Spaces go to sleep after a while without visitors. AiKhane's 5-minute check counts as a visitor, so
  the Space stays awake.
- If the Space shows a **Runtime error** that mentions `SEARCH_KEY`, the secret is missing or shorter than
  16 characters. Fix it in step c; the Space restarts by itself.
- On ZeroGPU hardware, `app.py` contains a small function that's never called. ZeroGPU won't start a Space
  without one; leave it in.
- A question asked again within 10 minutes is answered from the Space's memory, which spares the engines.
- **Updates.** Search engines change their pages, and ddgs releases fixes. If the Test button often finds
  nothing, open `requirements.txt` in the Space and change the `ddgs` version to the newest one listed on
  [pypi.org/project/ddgs](https://pypi.org/project/ddgs/). The Space rebuilds itself.

---

## Notes

- **Safety.** SafeSearch is strict, and AiKhane also drops adult sites from every result itself, from any source.
- **Blocked engines.** Search engines sometimes refuse a server (captchas, "access denied"). SearXNG and the
  Hugging Face app skip the ones that refuse and use the others. If they find nothing, AiKhane moves to the
  next source.
- **Privacy.** Searches carry only the user's question, never who asked. The servers keep no access logs.
  SearXNG's own log can show a question when a search engine fails, but never who asked it.
