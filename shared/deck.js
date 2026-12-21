/**
 * aeckit Media Deck Controller
 * Vanilla JS controller for vertical (9:16) and horizontal (16:9 / 4:5) decks.
 *
 * Usage:
 *   window.AeckitDeck.init({ autoplayMs: 3500, axis: 'vertical' });
 */
(function (global) {
  'use strict';

  function init(config = {}) {
    const AUTOPLAY_MS = Number(config.autoplayMs) || 3500;
    const SLIDE_TRANSITION_MS = Number(config.slideTransitionMs) || 640;
    const AXIS = config.axis === 'horizontal' ? 'horizontal' : 'vertical';

    const stageEl = document.getElementById('stage');
    const deckTrack = document.getElementById('deck-track');
    const slides = Array.from(document.querySelectorAll('.slide'));
    const totalSlides = slides.length;
    const progressFill = document.getElementById('progress-fill');
    const hudCounter = document.getElementById('hud-counter');
    const btnPrev = document.getElementById('btn-prev');
    const btnNext = document.getElementById('btn-next');
    const hudAutoplay = document.getElementById('hud-autoplay');
    const hudAutoplayLabel = document.getElementById('hud-autoplay-label');
    const hudAutoplayFill = document.getElementById('hud-autoplay-fill');

    if (!deckTrack || totalSlides === 0) return null;

    let currentIndex = 0;
    let isAutoPlaying = false;
    let autoplayTimer = null;
    const cleanupTimers = new Map();

    // Measure SVG path lengths in rendered CSS pixels (for vector-effect: non-scaling-stroke)
    function initSvgStrokeLengths() {
      const svgs = document.querySelectorAll('.diagram-frame svg');
      svgs.forEach((svg) => {
        let scale = 1;
        if (typeof svg.getScreenCTM === 'function') {
          const ctm = svg.getScreenCTM();
          if (ctm) {
            const s = Math.hypot(ctm.a, ctm.b);
            if (Number.isFinite(s) && s > 0) {
              scale = s;
            }
          }
        }
        const drawables = svg.querySelectorAll('.draw-path');
        drawables.forEach((el) => {
          let length = 600;
          if (typeof el.getTotalLength === 'function') {
            try {
              const raw = el.getTotalLength();
              if (Number.isFinite(raw) && raw > 0) {
                length = Math.ceil(Math.max(raw, raw * scale)) + 4;
              }
            } catch (_) {
              length = 600;
            }
          }
          el.style.setProperty('--len', String(length));
        });
      });
    }

    function parseHashIndex() {
      const match = window.location.hash.match(/^#slide-(\d+)$/i);
      if (!match) return 0;
      const parsed = parseInt(match[1], 10) - 1;
      if (Number.isNaN(parsed)) return 0;
      return Math.max(0, Math.min(totalSlides - 1, parsed));
    }

    function syncHash(index) {
      const targetHash = `#slide-${index + 1}`;
      if (window.location.hash !== targetHash) {
        history.replaceState(null, '', targetHash);
      }
    }

    function formatCounter(index) {
      const current = String(index + 1).padStart(2, '0');
      const total = String(totalSlides).padStart(2, '0');
      return `${current} / ${total}`;
    }

    function getTrackTransform(index) {
      return AXIS === 'horizontal'
        ? `translate3d(${-index * 100}%, 0, 0)`
        : `translate3d(0, ${-index * 100}%, 0)`;
    }

    function restartAutoplayProgressBar() {
      if (!hudAutoplayFill) return;
      hudAutoplayFill.style.transition = 'none';
      hudAutoplayFill.style.transform = 'scaleX(0)';
      if (!isAutoPlaying) return;
      void hudAutoplayFill.offsetWidth;
      hudAutoplayFill.style.transition = `transform ${AUTOPLAY_MS}ms linear`;
      hudAutoplayFill.style.transform = 'scaleX(1)';
    }

    function scheduleAutoplayTick() {
      clearTimeout(autoplayTimer);
      if (!isAutoPlaying) return;
      restartAutoplayProgressBar();
      autoplayTimer = setTimeout(() => {
        const nextIdx = (currentIndex + 1) % totalSlides;
        goToSlide(nextIdx, { fromAutoplay: true });
      }, AUTOPLAY_MS);
    }

    function setAutoPlay(enabled) {
      isAutoPlaying = Boolean(enabled);
      if (hudAutoplay) {
        hudAutoplay.classList.toggle('is-playing', isAutoPlaying);
        hudAutoplay.setAttribute('aria-pressed', String(isAutoPlaying));
      }
      if (hudAutoplayLabel) {
        const sec = (AUTOPLAY_MS / 1000).toFixed(1).replace(/\.0$/, '');
        hudAutoplayLabel.textContent = isAutoPlaying
          ? `Auto-Play: Active (${sec}s)`
          : 'Auto-Play: Paused';
      }

      if (isAutoPlaying) {
        scheduleAutoplayTick();
      } else {
        clearTimeout(autoplayTimer);
        autoplayTimer = null;
        restartAutoplayProgressBar();
      }
    }

    function goToSlide(targetIndex, options = {}) {
      const clamped = Math.max(0, Math.min(totalSlides - 1, targetIndex));
      const previousIndex = currentIndex;
      const isInitial = Boolean(options.initial);

      if (!isInitial && clamped === previousIndex) return;

      currentIndex = clamped;

      if (isInitial) {
        deckTrack.style.transition = 'none';
        deckTrack.style.transform = getTrackTransform(currentIndex);
        void deckTrack.offsetHeight;
        deckTrack.style.transition = '';
      } else {
        deckTrack.style.transform = getTrackTransform(currentIndex);
      }

      if (!isInitial && previousIndex !== currentIndex) {
        const prevSlide = slides[previousIndex];
        if (cleanupTimers.has(previousIndex)) {
          clearTimeout(cleanupTimers.get(previousIndex));
        }
        const timer = setTimeout(() => {
          if (currentIndex !== previousIndex) {
            prevSlide.classList.remove('is-active');
          }
          cleanupTimers.delete(previousIndex);
        }, SLIDE_TRANSITION_MS);
        cleanupTimers.set(previousIndex, timer);
      }

      if (cleanupTimers.has(currentIndex)) {
        clearTimeout(cleanupTimers.get(currentIndex));
        cleanupTimers.delete(currentIndex);
      }

      const activeSlide = slides[currentIndex];
      activeSlide.classList.remove('is-active');
      void activeSlide.offsetWidth;
      requestAnimationFrame(() => {
        activeSlide.classList.add('is-active');
      });

      if (progressFill) {
        progressFill.style.transform = `scaleX(${(currentIndex + 1) / totalSlides})`;
      }
      if (hudCounter) {
        hudCounter.textContent = formatCounter(currentIndex);
      }
      if (btnPrev) btnPrev.disabled = currentIndex === 0;
      if (btnNext) btnNext.disabled = currentIndex === totalSlides - 1;

      syncHash(currentIndex);

      if (isAutoPlaying) {
        scheduleAutoplayTick();
      }
    }

    window.addEventListener('keydown', (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      switch (event.code) {
        case 'ArrowDown':
        case 'ArrowRight':
        case 'Space':
          event.preventDefault();
          goToSlide(currentIndex + 1);
          break;
        case 'ArrowUp':
        case 'ArrowLeft':
          event.preventDefault();
          goToSlide(currentIndex - 1);
          break;
        case 'KeyA':
          event.preventDefault();
          setAutoPlay(!isAutoPlaying);
          break;
        case 'KeyH':
          event.preventDefault();
          document.body.classList.toggle('controls-hidden');
          break;
        case 'KeyG':
          event.preventDefault();
          document.body.classList.toggle('show-guides');
          break;
        case 'Home':
          event.preventDefault();
          goToSlide(0);
          break;
        case 'End':
          event.preventDefault();
          goToSlide(totalSlides - 1);
          break;
        default:
          if (event.key >= '1' && event.key <= String(totalSlides)) {
            event.preventDefault();
            goToSlide(parseInt(event.key, 10) - 1);
          }
          break;
      }
    });

    if (btnPrev) btnPrev.addEventListener('click', () => goToSlide(currentIndex - 1));
    if (btnNext) btnNext.addEventListener('click', () => goToSlide(currentIndex + 1));
    if (hudAutoplay) hudAutoplay.addEventListener('click', () => setAutoPlay(!isAutoPlaying));

    window.addEventListener('hashchange', () => {
      const idx = parseHashIndex();
      if (idx !== currentIndex) {
        goToSlide(idx);
      }
    });

    if (typeof ResizeObserver === 'function' && stageEl) {
      new ResizeObserver(() => initSvgStrokeLengths()).observe(stageEl);
    } else {
      window.addEventListener('resize', initSvgStrokeLengths);
    }

    initSvgStrokeLengths();
    goToSlide(parseHashIndex(), { initial: true });

    return {
      goToSlide,
      setAutoPlay,
      recalcSvgLengths: initSvgStrokeLengths,
      getCurrentIndex: () => currentIndex,
      getTotalSlides: () => totalSlides,
    };
  }

  global.AeckitDeck = { init };
})(window);
