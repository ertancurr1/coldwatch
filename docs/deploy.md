# Running the server

## On a laptop (enough for the project)

`npm start`, then open http://127.0.0.1:3000. Turn off sleep while you collect the 24 hours of history. The data is in `server/data/coldwatch.db` and survives restarts.

Free hosts such as Render's free plan delete local files on every restart, so the history would be lost. Use a laptop or a small VPS.

## On a Linux VPS

1. Install Node.js 22.13+ and copy the repository to `/opt/coldwatch`. Run `npm ci --omit=dev` in `server` and create `.env` there (`chmod 600 .env`).
2. Leave `HOST=127.0.0.1` and put Caddy in front, which adds HTTPS by itself. `/etc/caddy/Caddyfile`:
   ```
   coldwatch.example.com {
     reverse_proxy 127.0.0.1:3000
   }
   ```
   The login is sent with every request, so never open port 3000 to the internet without HTTPS.
3. `/etc/systemd/system/coldwatch.service`:
   ```
   [Unit]
   After=network-online.target
   [Service]
   WorkingDirectory=/opt/coldwatch/server
   ExecStart=/usr/bin/npm start
   Restart=always
   User=coldwatch
   [Install]
   WantedBy=multi-user.target
   ```
   Then `systemctl enable --now coldwatch`.

## Telegram

1. In Telegram write to **@BotFather**, send `/newbot` and copy the token into `TELEGRAM_BOT_TOKEN`.
2. Send any message to your new bot.
3. Open `https://api.telegram.org/bot<TOKEN>/getUpdates` in a browser and copy `message.chat.id` into `TELEGRAM_CHAT_ID`. For a group, add the bot to it and write a message there first.
4. Restart the server.
