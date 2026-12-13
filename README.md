# AI Interviewer

An AI-powered mock interview platform that conducts realistic technical and HR interviews using resume analysis, voice-to-text answers, AI speech synthesis, and detailed performance reports.

## Live Links

- **Frontend (Vercel):** [https://ai-interviewer-okay1.vercel.app/](https://ai-interviewer-okay1.vercel.app/)
- **Backend API (Render):** [https://ai-interviewer-sy.onrender.com/](https://ai-interviewer-sy.onrender.com/)
- **Backend Health Check:** [https://ai-interviewer-sy.onrender.com/api/health](https://ai-interviewer-sy.onrender.com/api/health)

> **Automatic Cold-Start Wake-Up:** On page load, the frontend silently pings configured backend health endpoints in the background with bounded retries so Render/serverless instances wake up automatically without blocking the UI.

---

## Features

- **Resume-Aware Interviews:** Upload a PDF resume (`pdf-parse`) to tailor interview questions to your skills, projects, and experience.
- **Voice-First Experience:** Built-in browser **Web Speech API** (`SpeechRecognition` for live voice-to-text answers and `speechSynthesis` for AI interviewer voice).
- **AI Evaluation & Reports:** Generates scores, confidence/communication metrics, question-by-question feedback, and downloadable PDF reports (`jspdf` + `html2canvas`).
- **Interview History & Credits:** Track past sessions and manage interview credits with Razorpay integration.
- **Dark / Light Mode:** Responsive UI with theme persistence.

---

## Tech Stack

- **Frontend (`frontend/`):** React 19, Vite, Tailwind CSS, Redux Toolkit, React Router, Axios, Motion, Web Speech API
- **Backend (`backend/` & `api/`):** Node.js, Express 5, Neon PostgreSQL (`@neondatabase/serverless`), JWT Auth (`jsonwebtoken`, `bcryptjs`), OpenRouter AI, Multer, `pdf-parse`, Razorpay

---

## Project Structure

```text
AI Interviewer/
├── frontend/               # React + Vite client application
│   └── src/
│       ├── pages/          # Auth, Home, Interview (Setup/Live/Report), History, Pricing
│       ├── redux/          # Redux store & user slice
│       └── utils/          # Silent backend wake-up & performance scoring
├── backend/                # Express API server & PostgreSQL repositories
│   ├── config/             # DB connection & JWT helpers
│   ├── controllers/        # Auth, User, Interview, Payment controllers
│   ├── routes/             # API route definitions
│   └── services/           # OpenRouter AI service
├── api/                    # Vercel serverless entry point
└── vercel.json             # Vercel build & API rewrite configuration
```

---

## Environment Variables

### Backend (`backend/.env`)
```env
DATABASE_URL=postgresql://USER:PASSWORD@HOST/neondb?sslmode=require
PORT=5000
JWT_SECRET=your-long-random-secret
OPENROUTER_API_KEY=sk-or-v1-...
RAZORPAY_KEY_ID=rzp_test_...
RAZORPAY_KEY_SECRET=your_razorpay_secret
FRONTEND_URL=https://ai-interviewer-okay1.vercel.app
```

### Frontend (`.env`)
```env
VITE_SERVER_URL=https://ai-interviewer-sy.onrender.com
```
*(Leave `VITE_SERVER_URL` empty when serving frontend + `/api` on the same origin via Vercel or Vite dev proxy.)*

---

## Local Development

```bash
# 1. Configure backend environment
cd backend
copy .env.example .env   # Fill in your values
npm install
npm run start            # Runs API on http://localhost:5000

# 2. Run frontend
cd ../frontend
npm install
npm run dev              # Runs UI on http://localhost:5173
```

## Testing & Build

```bash
# Run frontend & backend unit tests
npm test

# Build frontend for production
npm run build
```

---

## Deployment

- **Frontend (Vercel):** Uses `vercel.json` (`Framework Preset: Other`, output directory `frontend/dist`).
- **Backend (Render):** Deploy `backend/` with `npm start` (`node server.js`) and set the backend environment variables above.
