# Booking bot demo

A WhatsApp, Telegram and web chat bot for a made-up salon. It answers questions, shows free times, takes bookings, refuses double bookings, sends reminders and alerts the owner.

How it is safe: the AI only reads the customer's message and returns simple data (service, day, time). Prices, answers and free times always come from `business.json` and the database, so the AI cannot make them up. If the AI service is down, simple backup rules take over.

## Run it
Needs Node.js 22.13 or newer. There is nothing to install.

    npm test
    OWNER_KEY=choose-one npm start

Open http://localhost:3000 for the chat and http://localhost:3000/owner for the bookings.

## Put it live on Render
1. Put this folder in a private GitHub repo. Do not add keys to the code.
2. On Render, make a new Web Service from the repo. Build command: leave empty or `npm install`. Start command: `npm start`.
3. Add these under Environment:
   - `OWNER_KEY`: a long password you choose for the owner page
   - `TELEGRAM_BOT_TOKEN`: from @BotFather
   - `GEMINI_API_KEY`: from Google AI Studio
   - `OWNER_CHAT_ID`: send `/id` to your bot, then paste the number (for alerts)
   - `GEMINI_MODEL`: optional. The bot tries `gemini-3.5-flash-lite`, then `gemini-flash-latest`. If Google changes the names, set a new one here.
   - `AI_DAILY_LIMIT`: optional, default 500 AI calls a day
4. Deploy. Telegram connects by itself.

Then open `/health` on your site. It shows if the AI, Telegram and WhatsApp are working. It never shows keys.

## Turn on WhatsApp
You need a Meta developer account. Menu names may change, so check Meta's guide if something looks different.
1. At developers.facebook.com, create an app and choose the WhatsApp use case.
2. Open **API Setup**. Meta gives you a test number. Copy its **phone number ID** (not the phone number) and generate an access token. Add your own WhatsApp number as a recipient.
3. In **App settings, Basic**, copy the **App secret**.
4. On Render, add these four and deploy:
   - `WHATSAPP_TOKEN`: the access token
   - `WHATSAPP_PHONE_ID`: the phone number ID
   - `WHATSAPP_APP_SECRET`: the app secret
   - `WHATSAPP_VERIFY_TOKEN`: any long word you make up
5. In Meta, open **WhatsApp, Configuration**. Set the callback URL to `https://YOUR-SITE/whatsapp` and the verify token to the same word. Save, then subscribe to **messages**.
6. Send "hi" to the test number from your phone.

Good to know:
- The first access token is temporary. For real use, make a system user token in Meta Business Settings.
- For a client, use the client's own business number and Meta account. Meta will ask them to verify the number, and may need a payment method.
- WhatsApp allows normal messages only within 24 hours of the customer's last message. For later reminders, get a template approved and set `WHATSAPP_REMINDER_TEMPLATE` to its name (and `WHATSAPP_TEMPLATE_LANGUAGE` if it is not `en`). It needs three variables: service, business name, day and time. With no template, the owner gets an alert to remind the customer.
- Web chat customers do not get reminders, because the bot has no way to reach them.

Bookings are saved in `bookings.db`. On a free host this file can be wiped on restart, and the service can sleep, so reminders may be late. That is fine for a demo. For a real client, use a paid plan with a disk and set `DB_PATH` to a file on it.

## Use it for another business
Change `business.json`: name, hours, services, prices and answers. It assumes one staff member. More staff needs a code change.
