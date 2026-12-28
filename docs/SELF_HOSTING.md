# Run your own copy

Everything below fits in free plans, and none of it needs a card. The steps use Vercel and Neon, because that is how the live site runs. Any host that runs Next.js next to a Postgres database will do.

`APP_URL` stands for the address of your copy, such as `https://calendar.example.com`, without a slash at the end.

## 1. Host and database

1. Fork this repository and import it as a project in Vercel.
2. In the project, open **Storage**, create a **Neon** database on the Free plan and connect it to Production only. That sets `DATABASE_URL`. Preview deployments then can't reach real data.
3. Add these settings to Production:

| Setting | What it is |
| --- | --- |
| `APP_URL` | The address of your copy |
| `APP_SECRET` | Seals keys, links and titles in the database. Make one with `openssl rand -base64 48`, and keep it: with a new one, everybody has to connect again |
| `MAX_ACCOUNTS` | How many people fit. 25 suits the free plans |

The build creates the tables by itself.

## 2. Google sign-in

People can't do anything without this one. It takes a project at [console.cloud.google.com](https://console.cloud.google.com), and no billing account.

Google only lets you into that console with [2-step verification](https://docs.cloud.google.com/docs/authentication/mfa-requirement) turned on, so do that first. The console also offers a free trial. Skip it: [the trial wants a card](https://docs.cloud.google.com/free/docs/free-cloud-features), and nothing here needs it.

1. Create a project and enable the **Google Calendar API** for it.
2. Open **Google Auth Platform**. The first visit is a short form: a name, a support address, **External** as the audience, and a contact address.
3. Under **Branding**, add your home page, `APP_URL/privacy`, `APP_URL/terms` and your domain. Leave the logo out, because [with one, Google has to review the app](https://support.google.com/cloud/answer/15549049).
4. Under **Data Access**, add three permissions: `openid`, `https://www.googleapis.com/auth/userinfo.email` and `https://www.googleapis.com/auth/calendar.app.created`.
5. Under **Audience**, publish the app. Don't leave it in testing: then only people on a list can sign in, and Google ends their access [after seven days](https://support.google.com/cloud/answer/15549945).
6. Under **Clients**, create a **Web application** with the redirect address `APP_URL/api/google/callback`.
7. Put the two values you get in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, then deploy again. Google shows the secret [only this once](https://support.google.com/cloud/answer/15549257), so copy it before you close the box.

Google counts none of these permissions as sensitive. That is why it asks for no review, and why its [limit of 100 people](https://support.google.com/cloud/answer/7454865) for apps it hasn't reviewed doesn't apply. The console confirms it under **Verification Center**.

The console may offer you the Scaled Tier. Leave it off. The [standard one](https://developers.google.com/workspace/guides/quota-usage-tiers) never costs anything and allows 10,000 requests a minute, far more than 25 people need.

Until Google has checked your branding, its sign-in page shows the domain of your copy instead of the name. The [check](https://support.google.com/cloud/answer/15549049) is free:

1. Prove that the domain is yours. Add it in [Search Console](https://search.google.com/search-console/welcome), signed in with the account that owns the project, and put the TXT record you get there in your DNS. Leave the record in place afterwards.
2. Back under **Branding**, press **Verify branding**. Google allows five minutes for it.
3. When it has passed, press **Publish branding**. Only then does the name show.

## 3. Microsoft sign-in (optional)

Without this, people connect with a published calendar link, which works for every kind of Outlook account. The sign-in adds quicker updates, reminders, a full year ahead instead of about six months, and a way to spot invites that Google already has.

1. At [entra.microsoft.com](https://entra.microsoft.com), open **App registrations** and register an app for **any organizational directory and personal Microsoft accounts**. This needs a directory of your own. Students can get one through [Azure for Students](https://azure.microsoft.com/free/students/) without a card.
2. Add `APP_URL/api/microsoft/callback` as a redirect address of the type **Web**.
3. Under **API permissions**, add these delegated Microsoft Graph permissions: `Calendars.Read`, `email`, `offline_access`, `openid` and `profile`.
4. Under **Certificates & secrets**, create a client secret. Put it in `MICROSOFT_CLIENT_SECRET`, and the application ID in `MICROSOFT_CLIENT_ID`. Then deploy again.

The secret expires, so put the date on your calendar. Expect most schools and companies to refuse the sign-in at first: by default, [an administrator has to approve](https://mc.merill.net/message/MC1163922) every app that reads calendars.

## 4. The schedule

On Vercel there is nothing to do. The schedule is in [vercel.json](../vercel.json) and starts with the first production deployment.

Anywhere else, set `CRON_SECRET` and have a scheduler send this every 15 minutes:

```bash
curl -X POST -H "Authorization: Bearer $CRON_SECRET" "$APP_URL/api/sweep"
```

## 5. Try it

Open `APP_URL/app`, sign in, and connect a calendar. Google's page leaves the box for the calendar empty, so check it there. Then move an event in Outlook and press **Check now**.

To see what a published calendar holds before you connect it, run this. It reads the link the way the sync does, and writes nothing:

```bash
npm run read-link -- "https://outlook.office365.com/owa/calendar/…/calendar.ics"
```

To use real accounts on your own computer, copy `.env.example` to `.env.local`. Set `APP_URL=http://localhost:3000` and `DATABASE_URL=pglite:.data/local`, which needs no database server, and add `http://localhost:3000/api/google/callback` as a second redirect address at Google. Then:

```bash
npm run migrate
npm run dev
```

There is no schedule on your computer, so use **Check now**, or the `curl` line above.

## Staying within the free plans

- A run every 15 minutes comes to about 2,976 a month. Vercel's free plan allows [5,000 for all your projects together](https://vercel.com/docs/schedules/limits), so another schedule this frequent won't fit beside it.
- Crawlers can use up a month of computing time. [robots.ts](../src/app/robots.ts) asks them to stay away, and the Vercel Firewall can turn them away for real: set **AI Crawlers** to **Deny** under Bot Management.
- With [stand-ins](../stand-ins) for Google and Outlook, `npm run try` runs everything without using any of this.
