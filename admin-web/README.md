# LecVoice admin portal

Next.js site for administrators. It signs in with email and password against the existing API and calls the admin routes. Student and lecturer accounts cannot use it.

```bash
cd admin-web
npm install
npm run dev
```

Open http://localhost:3000. The API defaults to the Railway deployment. Override it with `NEXT_PUBLIC_API_URL` in `.env.local`.
