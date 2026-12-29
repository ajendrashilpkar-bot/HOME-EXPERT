# HOME EXPERT — MVP starter

A mobile-first home service booking app for Begumganj, Raisen, Madhya Pradesh.

## Run on Replit
1. Create a new **Node.js** Replit project.
2. Upload/extract all files from this ZIP into the project root.
3. Run `npm install`.
4. Click Run (the development command is `npm run dev`).

The app runs the API on port 3001 and Vite on port 5173. Replit's webview should open the Vite client.

## Demo access
- Admin mobile: `9999999999`
- Demo OTP: `123456`
- Worker mobile numbers: `9999999991` (electrician), `9999999992` (plumber)
- Demo OTP: `123456`

Use any other 10-digit mobile number for a customer account; in development the demo OTP is `123456`.

## Important before real launch
This is an MVP starter, not yet a production-hardened service. Development OTP is a demo and is NOT sent by SMS. Before accepting real customers:
- Integrate an SMS OTP provider (MSG91, Firebase Phone Auth, or another provider) in `/api/auth/send-otp`.
- Replace in-memory sessions with persistent, secure sessions/JWT and add rate limiting.
- Configure a persistent PostgreSQL database and backups (the starter currently uses a local JSON file).
- Set `ADMIN_PHONE` and `ADMIN_PIN` as Replit Secrets; add stronger admin authentication.
- Add worker/customer consent, privacy policy, terms, support number, cancellation rules and service-area confirmation.
- Test and secure all endpoints before public launch.

## Current features
- Responsive customer booking website/PWA-ready interface
- Electrician and plumber service categories
- Village selection and booking form
- OTP demo login flow
- Customer booking history
- Worker job dashboard
- Admin dashboard, booking status management, worker creation, village management and service pricing

## Android
This starter is a responsive web app and can be installed as a PWA from a supported Android browser. For a Play Store APK, package the customer experience with Expo/React Native or Capacitor and build/sign it separately.
