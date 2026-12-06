# Store privacy answers (draft)

Draft answers for Google Play's Data safety form, its background location declaration, and Apple's
App Privacy questions, as the app behaves today. Items marked **Owner** need a decision before
submission; a lawyer should read the privacy policy that these answers point to.

The privacy policy URL comes from the Market config (`fleet.courierApp.privacyPolicyUrl` in
`config/markets/<CODE>.json`; AU: `https://drive.mondapac.com/legal/courier-privacy`, a placeholder
until the page exists, **Owner**). The app links it on the sign-in screen and on the location
disclosure, and the same URL goes in both store consoles.

## Google Play: Data safety

General answers:

| Question                                                              | Answer                                                    |
| --------------------------------------------------------------------- | --------------------------------------------------------- |
| Does the app collect or share any of the required user data types?    | Yes                                                       |
| Is all user data collected encrypted in transit?                      | Yes (HTTPS only; a release build refuses an http API)     |
| Do you provide a way for users to request that their data is deleted? | Yes, **Owner**: the request route (support email or form) |
| Independent security review                                           | No                                                        |

Data types (all: collected, not shared, processed ephemerally = no, required, purpose "App
functionality"; location also "Fraud prevention, security and compliance" for delivery records):

| Category            | Type                         | Collected | Shared | Optional?                | Notes                                                                              |
| ------------------- | ---------------------------- | --------- | ------ | ------------------------ | ---------------------------------------------------------------------------------- |
| Location            | Precise location             | Yes       | No     | Required                 | Only while the courier is online, also in the background                           |
| Location            | Approximate location         | Yes       | No     | Required                 | Part of the same fixes                                                             |
| Personal info       | Email address                | Yes       | No     | Required                 | Sign-in                                                                            |
| Personal info       | Name, phone number           | Yes       | No     | Required                 | Courier profile, set during onboarding                                             |
| Personal info       | User IDs                     | Yes       | No     | Required                 | Courier account id                                                                 |
| Financial info      | Other financial info         | Yes       | No     | Required for contractors | Payouts through Stripe Connect (Stripe collects the bank details, not the app)     |
| Photos and videos   | Photos                       | Yes       | No     | Optional                 | Proof-of-delivery photo when the courier chooses photo over PIN; courier documents |
| Files and docs      | Files and docs               | Yes       | No     | Required                 | Courier documents (licence, insurance)                                             |
| App activity        | Other user-generated content | Yes       | No     | Required                 | Delivery steps, cold-chain temperatures, failure notes                             |
| Device or other IDs | Device or other IDs          | Yes       | No     | Optional                 | Expo push token, only if the courier allows notifications                          |

"Shared" is No: Mondapac's service providers (hosting, Google Maps or Apple Maps tiles, Expo push,
Stripe) process data on Mondapac's behalf, which Play does not count as sharing. Customers and the
shop of a delivery see the courier's position while it is on the way; that is the app's function
and is described in the policy. **Owner/lawyer**: confirm this reading for your policy.

Not collected: contacts, calendar, messages, microphone or audio, health, web browsing, installed
apps, advertising id, crash logs (none until an error reporter is added; then update this form).

## Google Play: background location declaration

- Feature: "While on shift, dispatch offers couriers nearby deliveries and shows customers where
  their order is; this needs the courier's location when the app is closed or the screen is off."
- In-app disclosure: `LocationPermissionScreen` (copy in `src/i18n/en.json`,
  `permissions.location.disclosure` and `sharedWith`), shown before any system prompt, with "Agree
  and continue" and "Not now". A second screen explains "Allow all the time" before that prompt.
- Video for review: sign in, tap Go online, show the disclosure, agree, grant "While using the app",
  continue, grant "Allow all the time", show the ongoing notification, go offline. Record it from a
  preview build (`release/ui-walk.py` walks the same path on an emulator).
- Foreground service type: `location` (`FOREGROUND_SERVICE_LOCATION` in `app.config.ts`).

## Apple: App Privacy

Data linked to the user, not used for tracking, purpose App Functionality:

| Apple type                                      | Why                                         |
| ----------------------------------------------- | ------------------------------------------- |
| Precise Location                                | Online shifts, background                   |
| Contact Info: Email Address, Name, Phone Number | Account and courier profile                 |
| Identifiers: User ID; Device ID (push token)    | Account; offer notifications                |
| User Content: Photos or Videos                  | Proof photos, documents                     |
| User Content: Other User Content                | Delivery steps, temperatures, failure notes |
| Financial Info: Other Financial Info            | Contractor payouts (Stripe)                 |

"Data used to track you": none. `NSPrivacyTracking` is false in the privacy manifest
(`app.config.ts`, `ios.privacyManifests`), which also lists the required-reason APIs (UserDefaults
CA92.1, file timestamps C617.1, system boot time 35F9.1, disk space E174.1).

Purpose strings (from `src/i18n/en.json`, `permissions.location.iosAlways`, `iosWhenInUse`,
`permissions.camera.ios`) are set by the expo-location and expo-camera plugins.

## What stays on the phone

- Session token, accepted delivery, waiting job updates: platform keystore (Keychain, Android
  Keystore), this device only, not in backups; removed at sign-out.
- A proof photo waiting for signal: a cache folder of the app (never in a device backup) until it
  uploads, then deleted;
  deleted at sign-out. Photos are re-encoded first, which strips EXIF and GPS data.
- A delivery PIN is never stored: a PIN delivery needs signal at the door.
