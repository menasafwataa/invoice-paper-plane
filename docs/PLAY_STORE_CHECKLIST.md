# Google Play checklist (items only the owner can do)
- [ ] Google Play developer account (one-time fee, identity check).
- [ ] Final app id in capacitor.config.json (currently com.example.almandoub) and published app URL.
- [ ] Privacy policy: /privacy page exists; fill the contact e-mail in src/routes/privacy.tsx; host publicly; paste URL in Play Console.
- [ ] Data safety form: collects e-mail and user-entered business data; ads via AdMob; data deletion: Settings > حذف بياناتي, full account deletion by e-mail request.
- [ ] AdMob account: fill src/lib/ads-config.ts (app id + unit ids), set enabled = true. Keep ads off invoice screens.
- [ ] Account deletion: in-app data wipe is built (delete_my_data). Deleting the login itself needs a backend admin function with a service key; add it once Cloud secrets are available.
- [ ] Android build: `npm i @capacitor/core @capacitor/cli @capacitor/android @capacitor-community/admob`, `npx cap add android`, `npx cap sync`, then build the AAB in Android Studio or a CI service (no phone-only way).
- [ ] Real-device test round, then Play internal testing track before public release.
