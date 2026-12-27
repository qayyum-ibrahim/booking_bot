# Booking bot demo

A Telegram and web chat bot for a made-up salon. It answers questions, shows free times, takes bookings, refuses double bookings, sends reminders and alerts the owner.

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
   - `GEMINI_MODEL`: optional. The default is `gemini-flash-latest`. If Google changes the name, set the new one here.
   - `AI_DAILY_LIMIT`: optional, default 500 AI calls a day
4. Deploy. Telegram connects by itself.

Bookings are saved in `bookings.db`. On a free host this file can be wiped on restart, and the service can sleep, so reminders may be late. That is fine for a demo. For a real client, use a paid plan with a disk and set `DB_PATH` to a file on it.

## Use it for another business
Change `business.json`: name, hours, services, prices and answers. It assumes one staff member. More staff needs a code change.
