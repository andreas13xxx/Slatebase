---
tags: [features]
---

# Create your own Google OAuth app

To sign in with Google in **Calendar** and **Mail Import**, every vault uses an OAuth app that **you** create at Google. Slatebase ships none and the server administrator does not enter one for you: the client ID and client secret belong to your vault, and only you as its owner can see and change them.

This guide takes you through it once. It works for the calendar and for the mail import; you can use **one** app for both.

> [!warning] Google changes its console
> Menu names and the order of steps in the Google Cloud Console change from time to time. Names in this guide are therefore given loosely ("something like …"). When your console differs, Google's own documentation is the authority: [Using OAuth 2.0 for web server applications](https://developers.google.com/identity/protocols/oauth2/web-server). Parts of this guide that were not checked against the current console are marked **(not verified)**.

---

## What you need

- A Google account (a normal one is enough)
- The Slatebase server is reachable at an **HTTPS address** and the administrator has set it as the **public base address** (Server Configuration → *Email* → link address). Without it Slatebase shows no redirect address and no sign-in is possible.
- You are the **owner** of the vault

---

## Step 1: Note the redirect address

1. Settings (`Ctrl+,`) → **Integrations → Calendar** or **Mail Import**
2. In the section **Google OAuth app**, copy the **redirect address** (button *Copy*)

You need a different address for each feature:

| Feature | Redirect address ends in |
|---------|--------------------------|
| Calendar | `/calendar-oauth/callback` |
| Mail Import | `/mail-oauth/callback` |

If you want one app for both, register **both** addresses (step 5).

---

## Step 2: Create a project

1. Open the [Google Cloud Console](https://console.cloud.google.com/) and sign in
2. Create a new project (something like *Slatebase*) and select it

---

## Step 3: Enable the APIs

In the project, enable the API of each feature you use (something like *APIs & Services → Library*):

| Feature | API |
|---------|-----|
| Calendar | **Google Calendar API** |
| Mail Import | **Gmail API** |

---

## Step 4: Set up the consent screen

Google asks for a consent screen before it issues a client ID (something like *APIs & Services → OAuth consent screen*; newer consoles call this area *Google Auth Platform*). **(not verified: exact field names)**

1. Give the app a name (for example *Slatebase*) and your email address as support and contact address
2. Audience / user type:
   - **External** works for every Google account. While the app is in *Testing* mode, **add your Google address as a test user**, otherwise Google refuses the sign-in.
   - **Internal** is only offered inside a Google Workspace organisation and needs no test users.
3. If Google asks for the data your app accesses (the *scopes*), these are the ones Slatebase requests:

| Feature | Scopes |
|---------|--------|
| Calendar | `https://www.googleapis.com/auth/calendar.readonly` (read only), `openid`, `email` |
| Mail Import | `https://mail.google.com/` (needed for IMAP access to Gmail), `openid`, `email` |

> [!note] Testing mode and the 7 days
> An *External* app in *Testing* mode works for up to 100 named test users, but Google lets its refresh tokens expire after **7 days**. The account then shows **Sign in again**. For lasting use, make the app *Internal* (Google Workspace) or go through Google's verification. The Gmail scope is one of Google's *restricted* scopes, so verification is demanding. **(not verified: current verification rules)**

---

## Step 5: Create the OAuth client ID

1. Create credentials of the type **OAuth client ID** (something like *APIs & Services → Credentials → Create credentials*)
2. Application type: **Web application**
3. Under **Authorized redirect URIs** add the address(es) from step 1 **exactly** as Slatebase shows them (including `https://`, no trailing slash added)
4. Create the client. Google now shows the **client ID** and the **client secret**. Copy both.

> [!tip] One app, two features
> Add both redirect addresses to the same client and enter the same client ID and secret in the calendar and in the mail import settings. Each vault saves its own copy.

---

## Step 6: Enter the credentials in Slatebase

1. Settings → **Integrations → Calendar** (or **Mail Import**) → section **Google OAuth app**
2. Paste the **client ID** and the **client secret**
3. **Save**

The secret is stored encrypted and never shown again. The field stays empty afterwards and the line *Client secret set* confirms it. Leave the field empty on later saves to keep the stored secret.

Until both values are set, the sign-in buttons stay disabled and say why.

---

## Step 7: Sign in

- **Calendar:** click **Connect Google account**
- **Mail Import:** click **Sign in with Google**

Sign in at Google and allow access. Google may warn that the app is not verified while it is in testing mode; you created it yourself, so you can continue. You return to Slatebase and the account is connected.

---

## If something fails

| Message at Google | Usual cause |
|-------------------|-------------|
| `redirect_uri_mismatch` | The redirect address in the Google client differs from the one Slatebase shows. Copy it again, character for character. |
| Access blocked / app not verified | Your address is not on the app's test user list (step 4), or the app is not published. |
| *Sign in again* after a few days | App in *Testing* mode: Google expires its tokens after 7 days (step 4). |

---

## See also

- [[Advanced/Integrations/Calendar]] — the calendar view
- [[Advanced/Integrations/Mail Import]] — importing and reading mail
- [[Admin/Server Configuration]] — the public base address
