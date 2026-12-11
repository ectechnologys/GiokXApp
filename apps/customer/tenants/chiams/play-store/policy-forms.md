# Chiam's Cleaning: Play Console policy forms

All of these are under **Policy and programs → App content** in Play Console.
Answers are based on what the app actually does (checked in the code on 2026-12-10).

---

## 1. Privacy policy

```
https://chiams.giokx.com/privacy
```

## 2. Ads

**Does your app contain ads?** → **No**

## 3. App access

**All or some functionality is restricted** → Yes, sign-in is needed for booking, chat, appointments and account.

Click **Add instructions** and fill in:

- **Name:** Review login
- **Username / phone:** `+60 11 1144 8288`
- **Password / code:** the 6-digit `code` in `tenants/chiams/review-login.json`
  (git-ignored; open it on this Mac)
- **Any other information:**

```
Enter the phone number on the sign-in screen and tap "Get my code on WhatsApp".
No message is sent to this review number; type the 6-digit code above instead.
If asked to complete a profile, use any name and the address
"Suria KLCC, Kuala Lumpur" (inside our service area).
Please do not complete a payment: bookings are for a real cleaning service.
```

Tick **"No other information is required to access my app"** only if that box is
offered alongside the instructions.

## 4. Content rating (IARC questionnaire)

- **Email:** your business email
- **Category:** **All Other App Types**
- Violence, fear, sexuality, language, controlled substances, crude humour, gambling: **No** to all
- **Does the app natively allow users to interact or exchange content with other users?** → **Yes**
  (customers chat with the company's team and crew, including photos and voice messages)
- **Does the app share the user's current physical location with other users?** → **No**
- **Does the app allow users to purchase digital goods?** → **No** (customers pay for a real-world cleaning service)
- **Is the app a web browser or search engine?** → **No**

Expected result: rated **Everyone / PEGI 3**, with a "Users interact" note.

## 5. Target audience and content

- **Target age groups:** **18 and over** only
- **Could your app unintentionally appeal to children?** → **No**

## 6. News app → **No**

## 7. COVID-19 contact tracing / status app → **No**

## 8. Government app → **No**

## 9. Financial features → **None of the above**
(the app takes card payments for cleaning through a payment provider; it isn't a banking, loan or investment app)

## 10. Health → **None** (not a health app)

---

## 11. Data safety

### Overview questions

| Question | Answer |
|---|---|
| Does your app collect or share any of the required user data types? | **Yes** |
| Is all of the user data collected by your app encrypted in transit? | **Yes** |
| Do you provide a way for users to request that their data is deleted? | **Yes** |
| Account creation method | **Phone number** (one-time code) |
| Delete account URL | `https://chiams.giokx.com/account`: customers sign in and tap **Delete account**. It's also in the app: Account → Delete account. |

### Data types: tick these, and for each one answer as below

For **every** type below:
- **Collected:** Yes. **Shared:** **No**. Data only goes to Chiam's and the service providers that run the app for you (hosting, Google Maps, WhatsApp code, payment provider), which Google does not count as "sharing".
- **Processed ephemerally?** No
- **Required or optional:** as listed
- **Purposes:** as listed (never tick Advertising or Analytics; the app has neither)

| Category → data type | Required / optional | Purposes |
|---|---|---|
| **Personal info → Name** | Required | App functionality, Account management |
| **Personal info → Email address** | Optional | App functionality, Account management, Developer communications |
| **Personal info → Phone number** | Required | App functionality, Account management, Developer communications |
| **Personal info → Address** | Required | App functionality |
| **Personal info → User IDs** | Required | App functionality, Account management |
| **Location → Precise location** | Optional | App functionality (pin the home address, check coverage) |
| **Location → Approximate location** | Optional | App functionality |
| **Financial info → Purchase history** | Required | App functionality, Account management |
| **Messages → Other in-app messages** | Optional | App functionality (chat with the team) |
| **Photos and videos → Photos** | Optional | App functionality (chat photos, profile photo, job photos) |
| **Audio → Voice or sound recordings** | Optional | App functionality (voice messages in chat) |
| **App activity → Other user-generated content** | Optional | App functionality (reviews and ratings) |
| **Device or other IDs** | Required | App functionality (push notifications) |

### Leave these unticked

- **Financial info → User payment info / Credit score / Other financial info:** card details are typed into the payment provider's own page in the browser, not into the app.
- Health and fitness, Contacts, Calendar (the app only adds bookings to the phone's own calendar; nothing is sent), Files and docs, Web browsing, App info and performance (no crash or analytics tools), Music, Videos.

---

## Reviewer sign-in

Set up on 2026-12-10: the number above takes its fixed code on Chiam's (and Chiam's Testing) and is never sent a message. Every other number signs in as before.
