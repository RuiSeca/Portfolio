/*=============== MUSIC EASTER EGG ===============
 * Listen to one of the piano tracks (Wonder or Divenire) to the very end: the site fades into space, flies
 * through a nebula past one line about Rui, settles into a night sky that says thank you, and plays a video of
 * Rui playing "Can't Help Falling in Love". A tap / click / Space / Enter skips the flight.
 * Leaving reverses the trip: the video drifts into the distance and the camera pulls back to the website.
 *   - Once per visit (a new visit can find it again).
 *   - The video only starts downloading once a visitor is past 60% of a song; the nebula is painted then too.
 *   - It waits while a project popup, the story viewer, the phone menu or a full-screen video is open,
 *     while another song is playing, or while the tab is hidden.
 * Both songs use the piano's player, window.mainAudio (created in main.js), so this only listens to it.
 */
(function () {
  const VIDEO_SRC = "assets/video/easter-egg-web.mp4";
  const POSTER_SRC = "assets/video/easter-egg-poster.jpg";
  const PRELOAD_AT = 0.6; // share of a song after which the video starts downloading
  const BEAT_MS = 900; // a quiet moment between the last note and the sky
  const FLIGHT_MS = 6000; // the flight through the nebula
  // the way out (ms after leaving): the camera pulls back for PULL_MS; the website is drawn again just before
  // space starts to fade; pressing again after HURRY_MS finishes at once (a double-click doesn't)
  const PULL_MS = 2200;
  const UNCOVER_MS = 1300;
  const REVEAL_MS = 1500;
  const HURRY_MS = 400;

  let shown = false; // once per visit
  let waiting = false; // a song finished, but something else is on screen
  let waitTimer = 0;
  let preloaded = null;
  let nebula = null;
  let egg = null; // the open overlay and what it needs to clean up

  const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const smooth = (a, b, x) => {
    const t = clamp((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  };

  function makeVideo() {
    const video = document.createElement("video");
    video.className = "egg__video";
    video.poster = POSTER_SRC;
    video.preload = "auto";
    video.controls = true;
    video.playsInline = true;
    video.setAttribute("playsinline", "");
    video.setAttribute("webkit-playsinline", "");
    video.width = 988;
    video.height = 720;
    video.volume = 0.85; // close to the piano tracks, which play at half volume (iPhones ignore this)
    video.setAttribute("aria-label", "Rui playing Can't Help Falling in Love on the piano");
    video.src = VIDEO_SRC;
    return video;
  }

  /* ---------- the nebula: soft clouds painted once, here in the browser, from layers of noise ---------- */
  const CLOUD_PIXELS = 320; // each cloud is painted small and scaled up, which keeps it soft
  // two colours, depth (0 far .. 1 near: how fast it comes at you), centre on screen, size (of the longer side)
  const CLOUDS = [
    { from: [40, 22, 104], to: [128, 68, 200], depth: 0.35, x: 0.5, y: 0.55, size: 1.3, spin: 0.08, seed: 11 }, // violet
    { from: [14, 46, 130], to: [72, 150, 236], depth: 0.55, x: 0.24, y: 0.34, size: 0.95, spin: -0.12, seed: 23 }, // blue
    { from: [112, 24, 94], to: [236, 112, 168], depth: 0.75, x: 0.77, y: 0.68, size: 0.88, spin: 0.14, seed: 37 }, // rose
    { from: [8, 80, 98], to: [108, 218, 206], depth: 1, x: 0.7, y: 0.22, size: 0.6, spin: -0.18, seed: 58 }, // teal
  ];

  function makeNoise(seed) {
    let state = seed >>> 0;
    const random = () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const grid = new Float32Array(65536);
    for (let i = 0; i < grid.length; i++) grid[i] = random();
    return (x, y) => {
      const fx = Math.floor(x);
      const fy = Math.floor(y);
      const xf = x - fx;
      const yf = y - fy;
      const x0 = fx & 255;
      const y0 = fy & 255;
      const x1 = (x0 + 1) & 255;
      const y1 = (y0 + 1) & 255;
      const u = xf * xf * (3 - 2 * xf);
      const v = yf * yf * (3 - 2 * yf);
      const a = grid[y0 * 256 + x0];
      const b = grid[y0 * 256 + x1];
      const c = grid[y1 * 256 + x0];
      const d = grid[y1 * 256 + x1];
      return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    };
  }

  // layered noise: large shapes plus ever finer detail
  const fbm = (noise, x, y, octaves) => {
    let sum = 0;
    let amplitude = 0.5;
    for (let i = 0; i < octaves; i++) {
      sum += amplitude * noise(x, y);
      x = x * 2.03 + 17.1;
      y = y * 2.03 + 9.2;
      amplitude *= 0.5;
    }
    return sum;
  };

  // one cloud, painted a few rows at a time so the page (and the music) never stutters
  function paintCloud(cloud, done) {
    const size = CLOUD_PIXELS;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d");
    const image = ctx.createImageData(size, size);
    const px = image.data;
    const noise = makeNoise(cloud.seed);
    let row = 0;
    const paint = () => {
      const started = performance.now();
      while (row < size && performance.now() - started < 9) {
        const v = (row / size) * 2 - 1;
        for (let col = 0; col < size; col++) {
          const u = (col / size) * 2 - 1;
          // bend the coordinates with more noise, which gives the swirled, gassy shapes
          const wx = fbm(noise, u * 1.6 + 5.2, v * 1.6 + 1.3, 4);
          const wy = fbm(noise, u * 1.6 + 8.7, v * 1.6 + 2.8, 4);
          const body = fbm(noise, u * 2.1 + wx * 2.6, v * 2.1 + wy * 2.6, 5);
          const ridge = 1 - Math.abs(2 * fbm(noise, u * 3.2 + wy * 1.8, v * 3.2 + wx * 1.8, 4) - 0.94);
          const edge = smooth(1, 0.18, Math.sqrt(u * u + v * v) + (wx - 0.47) * 0.8); // fades out, unevenly
          const density = smooth(0.36, 0.76, body) * edge;
          if (density <= 0.002) continue;
          const veins = Math.pow(clamp(ridge), 7) * density; // bright thin strands
          const mix = smooth(0.34, 0.66, wy);
          const glow = veins * 120 + density * density * density * 70;
          const i = (row * size + col) * 4;
          px[i] = cloud.from[0] + (cloud.to[0] - cloud.from[0]) * mix + glow;
          px[i + 1] = cloud.from[1] + (cloud.to[1] - cloud.from[1]) * mix + glow;
          px[i + 2] = cloud.from[2] + (cloud.to[2] - cloud.from[2]) * mix + glow;
          px[i + 3] = clamp(density * 0.95 + veins * 0.4) * 255;
        }
        row++;
      }
      if (row < size) {
        setTimeout(paint, 0);
        return;
      }
      ctx.putImageData(image, 0, 0);
      done(canvas);
    };
    paint();
  }

  function paintNebula() {
    const sky = { layers: CLOUDS.map((c) => ({ ...c, canvas: null })), ready: false, listeners: [], started: performance.now(), ms: 0 };
    let next = 0;
    const paintNext = () => {
      if (next >= sky.layers.length) {
        sky.ready = true;
        sky.ms = Math.round(performance.now() - sky.started);
        return;
      }
      const layer = sky.layers[next++];
      paintCloud(layer, (canvas) => {
        layer.canvas = canvas;
        sky.listeners.forEach((fn) => fn());
        setTimeout(paintNext, 0);
      });
    };
    setTimeout(paintNext, 0);
    return sky;
  }

  // draws the painted clouds; travel 0..1 is how far the flight has come (1 = where it comes to rest)
  function nebulaView(canvas, clouds) {
    const ctx = canvas.getContext("2d");
    let width = 0;
    let height = 0;
    let travel = 0;
    let appear = 1;
    const draw = (nextTravel = travel, nextAppear = appear) => {
      travel = nextTravel;
      appear = nextAppear;
      ctx.clearRect(0, 0, width, height);
      ctx.globalCompositeOperation = "screen";
      const side = Math.max(width, height);
      for (const c of clouds.layers) {
        if (!c.canvas) continue;
        const size = side * c.size * (1 + travel * (0.3 + c.depth * 1.35)); // nearer clouds grow faster
        const out = 1 + travel * c.depth * 1.25; // and slide off to the sides as we pass them
        const x = width / 2 + (c.x - 0.5) * width * out;
        const y = height / 2 + (c.y - 0.5) * height * out;
        ctx.globalAlpha = clamp(appear * (1 - Math.max(0, travel - 0.6) * c.depth * 1.5));
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(c.spin * travel * Math.PI);
        ctx.drawImage(c.canvas, -size / 2, -size / 2, size, size);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
    };
    const resize = () => {
      width = canvas.width = canvas.clientWidth; // one pixel per CSS pixel is plenty for soft clouds
      height = canvas.height = canvas.clientHeight;
      draw();
    };
    const redraw = () => draw();
    clouds.listeners.push(redraw); // a layer that finishes late appears as soon as it's painted
    window.addEventListener("resize", resize);
    resize();
    return {
      draw,
      stop() {
        window.removeEventListener("resize", resize);
        clouds.listeners = clouds.listeners.filter((fn) => fn !== redraw);
      },
    };
  }

  /* ---------- the night sky: stars that stream past during the flight, then twinkle; now and then a shooting star ---------- */
  function startSky(canvas) {
    const ctx = canvas.getContext("2d");
    let stars = [];
    let meteor = null;
    let nextMeteor = Infinity;
    let flight = null; // { start, duration, onStep, onEnd, back }
    let due = 0; // pulling back: stars waiting to come in from the edges
    let width = 0;
    let height = 0;
    let raf = 0;
    let last = 0;

    const newStar = (x, y) => {
      const big = Math.random() < 0.08;
      return {
        x,
        y,
        r: big ? 1.1 + Math.random() * 0.8 : 0.35 + Math.random() * 0.75,
        a: 0.35 + Math.random() * 0.6,
        speed: 0.4 + Math.random() * 1.3,
        phase: Math.random() * Math.PI * 2,
        warm: Math.random() < 0.12,
        depth: 0.35 + Math.random() * 0.65,
      };
    };

    const resize = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      const count = Math.min(260, Math.round((width * height) / 5200));
      stars = Array.from({ length: count }, () => newStar(Math.random() * width, Math.random() * height));
      if (calm()) draw(0, 0);
    };

    // pulling back, the stars gather towards the middle: new ones come in from the screen's edges and take the
    // place of those that have gone furthest into the distance
    const refill = (amount) => {
      due += stars.length * 1.2 * amount;
      for (; due >= 1; due--) {
        let sunk = 0; // the star nearest the middle
        let closest = Infinity;
        for (let i = 0; i < stars.length; i++) {
          const d = (stars[i].x - width / 2) ** 2 + (stars[i].y - height / 2) ** 2;
          if (d < closest) {
            closest = d;
            sunk = i;
          }
        }
        // a random point along the four edges
        const along = Math.random() * 2 * (width + height);
        stars[sunk] =
          along < 2 * width
            ? newStar(along % width, along < width ? 0 : height)
            : newStar(along < 2 * width + height ? 0 : width, (along - 2 * width) % height);
      }
    };

    // rush: how fast the stars are streaming outwards, or inwards when negative (share of their distance from
    // the centre, per second)
    function draw(time, rush, dt = 0) {
      ctx.clearRect(0, 0, width, height);
      const cx = width / 2;
      const cy = height / 2;
      if (rush < 0) refill(-rush * dt);
      for (let i = 0; i < stars.length; i++) {
        let s = stars[i];
        let tail = 0;
        if (rush !== 0) {
          const move = rush * s.depth;
          s.x += (s.x - cx) * move * dt;
          s.y += (s.y - cy) * move * dt;
          tail = move * 0.09; // the streak trails behind, whichever way the star is going
          if (rush > 0 && (s.x < -20 || s.x > width + 20 || s.y < -20 || s.y > height + 20)) {
            // flown past: a new one comes out of the distance, near the middle
            const angle = Math.random() * Math.PI * 2;
            const radius = 12 + Math.random() * Math.min(width, height) * 0.22;
            s = stars[i] = newStar(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
          }
        }
        const twinkle = calm() ? 1 : 0.72 + 0.28 * Math.sin(s.phase + (time / 1000) * s.speed);
        // pulling back, stars dim as they sink into the distance near the middle
        const distant = rush < 0 ? clamp(Math.hypot(s.x - cx, s.y - cy) / (Math.min(width, height) * 0.18)) : 1;
        ctx.globalAlpha = s.a * twinkle * distant;
        const colour = s.warm ? "#ffe2b0" : "#e8eeff";
        const dx = (s.x - cx) * tail;
        const dy = (s.y - cy) * tail;
        if (dx * dx + dy * dy > 4) {
          ctx.strokeStyle = colour;
          ctx.lineWidth = s.r * 1.5;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(s.x - dx, s.y - dy);
          ctx.lineTo(s.x, s.y);
          ctx.stroke();
        } else {
          ctx.fillStyle = colour;
          ctx.beginPath();
          ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      if (meteor) {
        const t = (time - meteor.start) / 900;
        if (t >= 1) {
          meteor = null;
        } else {
          const x = meteor.x + meteor.dx * t;
          const y = meteor.y + meteor.dy * t;
          const streak = ctx.createLinearGradient(x, y, x - meteor.dx * 0.22, y - meteor.dy * 0.22);
          streak.addColorStop(0, "rgba(235, 242, 255, 0.9)");
          streak.addColorStop(1, "rgba(235, 242, 255, 0)");
          ctx.globalAlpha = Math.sin(Math.PI * t);
          ctx.strokeStyle = streak;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x - meteor.dx * 0.22, y - meteor.dy * 0.22);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    }

    const frame = (time) => {
      const dt = Math.min(0.05, last ? (time - last) / 1000 : 1 / 60);
      last = time;
      let rush = 0;
      if (flight) {
        // (a frame's timestamp can be a little older than the moment the flight was launched)
        const elapsed = Math.max(0, time - flight.start);
        const p = clamp(elapsed / flight.duration);
        const travel = 0.4 * p + 0.6 * (0.5 - 0.5 * Math.cos(Math.PI * p));
        if (flight.back) {
          // the same path in reverse, quicker: under way at once, easing off as the website appears
          rush = -1.5 * Math.pow(Math.sin(Math.PI * (0.08 + 0.84 * p)), 0.7);
          flight.onStep(1 - travel, 1);
        } else {
          // sets off, cruises, then eases to a stop: the movement lasts the whole way through
          rush = 1.15 * Math.pow(Math.sin(Math.PI * Math.min(1, p * 0.92 + 0.04)), 0.7) * (1 - smooth(0.82, 1, p));
          flight.onStep(travel, smooth(0, 1400, elapsed));
        }
        if (p >= 1) {
          const { onEnd } = flight;
          land();
          onEnd();
        }
      }
      if (!meteor && time > nextMeteor) {
        meteor = {
          start: time,
          x: Math.random() * width * 0.7,
          y: Math.random() * height * 0.35,
          dx: 180 + Math.random() * 160,
          dy: 70 + Math.random() * 70,
        };
        nextMeteor = time + 5000 + Math.random() * 5000;
      }
      draw(time, rush, dt);
      raf = requestAnimationFrame(frame);
    };

    // the flight is over: calm sky from now on, with the first shooting star a few seconds later
    function land() {
      flight = null;
      nextMeteor = performance.now() + 4000;
    }

    window.addEventListener("resize", resize);
    resize();
    if (!calm()) raf = requestAnimationFrame(frame);
    return {
      fly(duration, onStep, onEnd) {
        flight = { start: performance.now(), duration, onStep, onEnd };
      },
      pullBack(duration, onStep) {
        meteor = null;
        nextMeteor = Infinity;
        flight = { start: performance.now(), duration, onStep, onEnd: () => {}, back: true };
      },
      land,
      stop() {
        cancelAnimationFrame(raf);
        window.removeEventListener("resize", resize);
      },
    };
  }

  // fade the sound out, then pause. iPhones ignore volume changes, so there it pauses straight away
  function fadeOutSound(video, ms) {
    const from = video.volume * 0.9;
    video.volume = from;
    if (Math.abs(video.volume - from) > 0.001) {
      video.pause();
      return;
    }
    const started = performance.now();
    const step = () => {
      const left = 1 - (performance.now() - started) / ms;
      if (video.paused || left <= 0) {
        video.pause();
        return;
      }
      video.volume = from * left;
      setTimeout(step, 40);
    };
    step();
  }

  /* ---------- open / leave / close ---------- */
  function open() {
    const audio = window.mainAudio;
    const returnFocus = document.activeElement;
    const video = preloaded || makeVideo();
    preloaded = null;
    nebula = nebula || paintNebula();
    const still = calm();
    const touch = window.matchMedia("(pointer: coarse)").matches;

    const root = document.createElement("div");
    root.className = "egg";
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.setAttribute("aria-labelledby", "egg-title");
    root.tabIndex = -1; // takes focus itself, so no button looks pre-selected; Tab goes to the close button
    root.innerHTML =
      '<canvas class="egg__nebula" aria-hidden="true"></canvas>' +
      '<canvas class="egg__sky" aria-hidden="true"></canvas>' +
      '<button type="button" class="egg__close" aria-label="Back to the site"><i class="ri-close-line" aria-hidden="true"></i></button>' +
      '<div class="egg__content">' +
      '<p class="egg__quote">Piano gives me rhythm.<br />Astronomy keeps me curious.</p>' +
      '<p class="egg__line egg__line--1" id="egg-title">You listened to the very end. <span class="egg__thanks">Thank you.</span></p>' +
      '<p class="egg__line egg__line--2">Looks like you’re curious about what I do, so here’s a little secret: me, playing in real life.</p>' +
      '<figure class="egg__stage">' +
      '<div class="egg__frame">' +
      '<button type="button" class="egg__play" hidden><i class="ri-play-fill" aria-hidden="true"></i> Play</button>' +
      "</div>" +
      '<figcaption class="egg__title">Can’t Help Falling in Love</figcaption>' +
      "</figure>" +
      '<button type="button" class="egg__back">Back to the site</button>' +
      "</div>" +
      '<p class="egg__skip" aria-hidden="true">' + (touch ? "Tap" : "Click") + " to skip</p>";

    const frameBox = root.querySelector(".egg__frame");
    const playButton = root.querySelector(".egg__play");
    frameBox.insertBefore(video, playButton);
    document.body.appendChild(root);
    document.documentElement.classList.add("egg-open"); // page stays where it is; chat bubble hidden

    const view = nebulaView(root.querySelector(".egg__nebula"), nebula);
    const sky = startSky(root.querySelector(".egg__sky"));
    const timers = [];
    const later = (ms, fn) => timers.push(setTimeout(fn, ms));
    const clearTimers = () => timers.splice(0).forEach(clearTimeout);
    let flying = false;

    // start the video; browsers that block autoplay with sound (Safari) get a large Play button instead
    const play = () => {
      const attempt = video.play();
      if (attempt && attempt.catch) {
        attempt.then(() => (playButton.hidden = true)).catch(() => (playButton.hidden = false));
      }
    };
    playButton.addEventListener("click", play);
    video.addEventListener("play", () => (playButton.hidden = true));
    video.addEventListener("ended", () => {
      if (!egg || egg.leftAt) return;
      root.classList.add("egg--ended");
      root.querySelector(".egg__back").focus({ preventScroll: true });
    });

    // the thank-you, the secret, then the video: [first line, second line, video, play] in ms from now
    const showMessage = ([first, second, stage, start]) => {
      later(first, () => root.classList.add("egg--step1"));
      later(second, () => root.classList.add("egg--step2"));
      later(stage, () => root.classList.add("egg--step3"));
      later(start, play);
    };

    // end of the flight, either by arriving or because the visitor skipped it
    const endFlight = (skipped) => {
      if (!flying) return;
      flying = false;
      clearTimers();
      sky.land();
      view.draw(1, 1);
      root.classList.remove("egg--flying", "egg--hint", "egg--quote");
      root.classList.add("egg--settled"); // the clouds fade to a faint glow behind the words
      if (skipped) root.classList.add("egg--skipped");
      showMessage(skipped ? [150, 850, 1500, 2000] : [200, 1700, 3300, 3800]);
    };

    // once the sky has faded fully in, nothing underneath can be seen: stop drawing it (much smoother)
    const cover = () => {
      if (egg && egg.root === root && !egg.leftAt && root.classList.contains("is-in")) {
        document.documentElement.classList.add("egg-covered");
      }
    };
    root.addEventListener("transitionend", (e) => {
      if (e.target === root && e.propertyName === "opacity") cover();
    });
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        root.classList.add("is-in");
        if (still) cover(); // no fade to wait for
      })
    );
    if (still) {
      // reduced motion: no flight; a still, faint nebula, the line as a small heading, everything at once
      root.classList.add("egg--calm", "egg--settled", "egg--step1", "egg--step2", "egg--step3");
      view.draw(1, 1);
      later(600, play);
    } else {
      flying = true;
      root.classList.add("egg--flying");
      sky.fly(FLIGHT_MS, (travel, appear) => view.draw(travel, appear), () => endFlight(false));
      later(1200, () => root.classList.add("egg--hint"));
      later(2000, () => root.classList.add("egg--quote"));
      later(5200, () => root.classList.remove("egg--quote"));
      later(FLIGHT_MS + 600, () => endFlight(false)); // in case frames stall (e.g. the tab is hidden)
    }

    // ✕, Back to the site and Escape: the camera pulls back to the website. A quick exit instead during the
    // first flight or with reduced motion, and when pressed again to hurry the pull-back along
    const exit = () => {
      if (!egg || egg.root !== root) return;
      if (egg.leftAt) {
        if (performance.now() - egg.leftAt > HURRY_MS) close();
      } else if (flying || still) {
        close();
      } else {
        leave();
      }
    };
    root.querySelector(".egg__close").addEventListener("click", exit);
    root.querySelector(".egg__back").addEventListener("click", exit);
    root.addEventListener("click", (e) => {
      if (e.target.closest(".egg__close, .egg__back")) return; // they have their own listener
      if (egg && egg.leftAt) exit();
      else if (flying) endFlight(true);
    });

    // Escape leaves; Space / Enter skip the flight; Tab stays inside.
    // Capture phase: nothing underneath reacts to these keys.
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.stopImmediatePropagation();
        exit();
      } else if (egg && egg.leftAt) {
        if (e.key === "Tab" || e.key === " ") e.preventDefault(); // nothing left to move to or scroll
      } else if (flying && (e.key === " " || e.key === "Enter") && !(e.target.closest && e.target.closest(".egg__close"))) {
        e.preventDefault();
        e.stopImmediatePropagation();
        endFlight(true);
      } else if (e.key === "Tab") {
        const items = [...root.querySelectorAll("button, video")].filter((el) => !el.hidden && getComputedStyle(el).visibility !== "hidden");
        const first = items[0];
        const last = items[items.length - 1];
        const outside = document.activeElement === root || !root.contains(document.activeElement);
        if (e.shiftKey && (document.activeElement === first || outside)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (document.activeElement === last || outside)) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey, true);

    egg = { root, video, later, clearTimers, sky, view, onKey, returnFocus, leftAt: 0 };
    root.focus({ preventScroll: true });
    if (audio && !audio.paused) audio.pause();
  }

  // the way out is the way in, reversed: the video drifts into the distance while the camera pulls back through
  // the nebula, then space fades and the website is there
  function leave() {
    const { root, video, later, clearTimers, sky, view } = egg;
    egg.leftAt = performance.now();
    clearTimers(); // nothing still waiting may start the video
    root.focus({ preventScroll: true });
    // shrink towards the middle of what's on screen: a small screen may have scrolled down. The height is kept,
    // so the scroll position can't jump as the content gets smaller
    root.style.setProperty("--egg-height", root.scrollHeight + "px");
    root.querySelector(".egg__content").style.transformOrigin = "50% " + (root.scrollTop + root.clientHeight / 2) + "px";
    root.classList.remove("egg--hint", "egg--quote");
    root.classList.add("egg--leaving");
    fadeOutSound(video, 900);
    sky.pullBack(PULL_MS, (travel, appear) => view.draw(travel, appear));
    later(UNCOVER_MS, () => document.documentElement.classList.remove("egg-covered"));
    later(REVEAL_MS, () => close(true));
  }

  // the quick exit, and the last step of leave() (arriving: the camera keeps moving while space fades)
  function close(arriving) {
    if (!egg) return;
    const { root, video, clearTimers, sky, view, onKey, returnFocus, leftAt } = egg;
    egg = null;
    clearTimers();
    if (!arriving) {
      sky.land(); // a closed sky must not finish its flight and start the video
      if (leftAt) root.classList.add("egg--hurry");
    }
    window.removeEventListener("keydown", onKey, true);
    video.pause();
    root.classList.remove("is-in");
    root.classList.add("is-out");
    document.documentElement.classList.remove("egg-open", "egg-covered"); // the page is back before the sky fades
    if (returnFocus && returnFocus.focus && document.contains(returnFocus)) returnFocus.focus({ preventScroll: true });
    setTimeout(
      () => {
        sky.stop();
        view.stop();
        video.removeAttribute("src");
        video.load(); // stops any further download
        root.remove();
      },
      calm() ? 0 : 900
    );
  }

  /* ---------- when to open ---------- */
  function somethingElseOnScreen() {
    const audio = window.mainAudio;
    return (
      document.hidden ||
      (audio && !audio.paused) || // they started another song: let it play
      !!document.querySelector("#projectModal.active") ||
      !!document.querySelector("#story-modal:not(.hidden)") ||
      document.documentElement.classList.contains("menu-open") ||
      !!(document.fullscreenElement || document.webkitFullscreenElement)
    );
  }

  function tryOpen() {
    clearTimeout(waitTimer);
    if (!waiting || shown) return;
    if (somethingElseOnScreen()) {
      waitTimer = setTimeout(tryOpen, 700); // only polls while a finished song is waiting to be thanked
      return;
    }
    waiting = false;
    shown = true;
    open();
  }

  function init() {
    const audio = window.mainAudio;
    if (!audio) return;
    audio.addEventListener("timeupdate", () => {
      if (!shown && !preloaded && audio.duration && audio.currentTime / audio.duration >= PRELOAD_AT) {
        preloaded = makeVideo();
        nebula = nebula || paintNebula();
      }
    });
    // "ended" only fires when a song reaches its real end (not on pause or when switching songs)
    audio.addEventListener("ended", () => {
      if (shown) return;
      waiting = true;
      clearTimeout(waitTimer);
      waitTimer = setTimeout(tryOpen, BEAT_MS);
    });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && waiting) {
        clearTimeout(waitTimer);
        waitTimer = setTimeout(tryOpen, BEAT_MS);
      }
    });
  }

  // main.js creates window.mainAudio on DOMContentLoaded; this script is loaded after it
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
