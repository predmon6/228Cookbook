# Hands-Free Cookbook

IMS 228 final project: Ana Avramov, Kennedy O'Daniel, Payton Redmon.

A cookbook you control with hand gestures, so you can cook with messy hands. Recipes come live from
[Budget Bytes](https://www.budgetbytes.com). Hand and face tracking use Google MediaPipe in the browser.

## Run it

```bash
npm install
npm start          # http://localhost:3000
npm test           # recipe parser tests
```

Use Chrome and allow camera access. Everything also works with the keyboard (press `?` for the guide).

## Features

- **Gesture navigation.** Point to move through recipes and steps, thumbs up to open, thumbs down to go back.
  Hold a pose until the ring fills; that delay keeps stray movements from triggering anything.
- **Read aloud.** ✊ Fist reads the current step out loud (or the highlighted recipe's name while browsing).
  Do it again to stop. After any gesture there's a one-second pause before the next one counts.
- **Hand-controlled timer** (always visible). Open palm starts or pauses it, ✌️ adds a minute. Reset is the button or R.
  Thumbs up during a step that mentions a time ("simmer 10 minutes") sets that timer. The timer chimes when it's
  done, and it keeps running if you reload the page.
- **Progress bar** (always visible). There's one segment per step. Progress is saved per recipe and appears
  on the home screen under "Continue cooking".
- **Attention gating.** The face tracker checks whether you're looking at the screen. While you aren't, gestures
  are ignored. **Train attention** records what "looking" and "looking away" look like for you and uses
  them instead of the default rule. Your training data stays in the browser.
  *Currently turned off:* gestures always work, and the training button is hidden from the page.

## Structure

```
server.js              Express: serves /public and the /api routes, with a 1-hour cache
lib/budgetbytes.js     Budget Bytes client: WordPress REST listings and JSON-LD recipe parsing
public/index.html      Layout: browse view, cook view, HUD, dialogs
public/styles.css
public/js/app.js       Views, actions, keyboard, attention trainer
public/js/vision.js    Camera, MediaPipe GestureRecognizer and FaceLandmarker
public/js/gestures.js  Landmarks to poses, plus hold-to-fire logic
public/js/attention.js Face features, default rule, kNN on trained samples
public/js/timer.js     Kitchen timer with Web Audio chime
public/js/store.js     localStorage helpers (progress, timer, training)
```

API: `GET /api/home`, `GET /api/search?q=`, `GET /api/recipe?url=` (only `https://www.budgetbytes.com` URLs are accepted).
