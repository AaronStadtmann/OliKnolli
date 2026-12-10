/*
 * Gemeinsame kleine Interaktionen für index.html und hauptseite.html.
 * Läuft ohne Bibliotheken; GSAP wird nur genutzt, wenn es geladen ist.
 */
document.addEventListener('DOMContentLoaded', function () {
    'use strict';

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    /* Logo-Tilt auf der Startseite (vorher in aoa.js) */
    const tiltLogo = document.querySelector('[data-tilt]');
    if (tiltLogo && window.gsap && !reduceMotion && window.matchMedia('(pointer: fine)').matches) {
        const rotateX = gsap.quickTo(tiltLogo, 'rotationX', { duration: 0.35, ease: 'power2.out' });
        const rotateY = gsap.quickTo(tiltLogo, 'rotationY', { duration: 0.35, ease: 'power2.out' });

        tiltLogo.addEventListener('pointermove', function (event) {
            const bounds = tiltLogo.getBoundingClientRect();
            const horizontal = (event.clientX - bounds.left) / bounds.width - 0.5;
            const vertical = (event.clientY - bounds.top) / bounds.height - 0.5;
            rotateX(vertical * -14);
            rotateY(horizontal * 14);
        });
        tiltLogo.addEventListener('pointerleave', function () {
            rotateX(0);
            rotateY(0);
        });
    }

    /* Seitenleiste: aktuellen Bereich markieren */
    const navLinks = Array.from(document.querySelectorAll('.app-nav a[data-nav-target]'));
    if (navLinks.length && 'IntersectionObserver' in window) {
        const sections = navLinks
            .map(link => document.getElementById(link.dataset.navTarget))
            .filter(Boolean)
            .filter(section => section.id !== 'inhalt');
        const visible = new Map();

        function markActive(id) {
            navLinks.forEach(function (link) {
                if (link.dataset.navTarget === id) {
                    link.setAttribute('aria-current', 'true');
                } else {
                    link.removeAttribute('aria-current');
                }
            });
        }

        const observer = new IntersectionObserver(function (entries) {
            entries.forEach(function (entry) {
                visible.set(entry.target.id, entry.isIntersecting ? entry.intersectionRatio : 0);
            });
            if (window.scrollY < 80) {
                markActive('inhalt');
                return;
            }
            let bestId = null;
            let bestRatio = 0;
            visible.forEach(function (ratio, id) {
                if (ratio > bestRatio) {
                    bestRatio = ratio;
                    bestId = id;
                }
            });
            if (bestId) {
                markActive(bestId);
            }
        }, { rootMargin: '-20% 0px -45% 0px', threshold: [0, 0.25, 0.5, 0.75, 1] });

        sections.forEach(section => observer.observe(section));
        markActive('inhalt');
    }

    /*
     * Easter Egg im Logo der Hauptseite.
     * Spielerischer Zugang, KEIN Zugriffsschutz: secret.html ist für alle abrufbar,
     * die den Dateinamen kennen.
     * Auslöser: Maus 1,2 s über dem Logo, Tastaturfokus 1,2 s auf dem Logo oder
     * Touch-Long-Press 0,8 s. Danach ist das Türchen sichtbar und per Tab erreichbar.
     */
    const egg = document.querySelector('[data-brand-egg]');
    if (!egg) {
        return;
    }

    const door = egg.querySelector('.brand-egg-door');
    const logo = egg.querySelector('.brand-egg-logo');
    const HOVER_DELAY = 1200;
    const PRESS_DELAY = 800;
    const HIDE_DELAY = 600;
    let revealTimer = null;
    let hideTimer = null;
    let suppressNextClick = false;
    let ignoreNextFocus = false;

    function clearTimers() {
        window.clearTimeout(revealTimer);
        window.clearTimeout(hideTimer);
    }

    function setRevealed(isRevealed) {
        egg.classList.toggle('is-revealed', isRevealed);
        door.setAttribute('aria-hidden', String(!isRevealed));
        door.tabIndex = isRevealed ? 0 : -1;
    }

    function scheduleReveal(delay) {
        clearTimers();
        revealTimer = window.setTimeout(function () {
            setRevealed(true);
        }, delay);
    }

    function scheduleHide() {
        clearTimers();
        hideTimer = window.setTimeout(function () {
            if (!egg.contains(document.activeElement) && !egg.matches(':hover')) {
                setRevealed(false);
            }
        }, HIDE_DELAY);
    }

    egg.addEventListener('pointerenter', function (event) {
        if (event.pointerType === 'mouse') {
            scheduleReveal(HOVER_DELAY);
        }
    });
    egg.addEventListener('pointerleave', function (event) {
        if (event.pointerType === 'mouse') {
            scheduleHide();
        }
    });

    logo.addEventListener('focus', function () {
        if (ignoreNextFocus) {
            ignoreNextFocus = false;
            return;
        }
        if (!egg.classList.contains('is-revealed')) {
            scheduleReveal(HOVER_DELAY);
        }
    });
    egg.addEventListener('focusout', function (event) {
        if (!egg.contains(event.relatedTarget)) {
            scheduleHide();
        }
    });

    logo.addEventListener('pointerdown', function (event) {
        if (event.pointerType === 'mouse') {
            return;
        }
        clearTimers();
        revealTimer = window.setTimeout(function () {
            suppressNextClick = true;
            setRevealed(true);
        }, PRESS_DELAY);
    });
    ['pointerup', 'pointercancel'].forEach(function (type) {
        logo.addEventListener(type, function (event) {
            if (event.pointerType !== 'mouse' && !egg.classList.contains('is-revealed')) {
                window.clearTimeout(revealTimer);
            }
        });
    });
    logo.addEventListener('contextmenu', function (event) {
        if (egg.classList.contains('is-revealed')) {
            event.preventDefault();
        }
    });
    logo.addEventListener('click', function (event) {
        if (suppressNextClick) {
            event.preventDefault();
            suppressNextClick = false;
        }
    });

    document.addEventListener('pointerdown', function (event) {
        if (!egg.contains(event.target) && egg.classList.contains('is-revealed')) {
            clearTimers();
            setRevealed(false);
        }
    });

    egg.addEventListener('keydown', function (event) {
        if (event.key === 'Escape' && egg.classList.contains('is-revealed')) {
            const doorHadFocus = document.activeElement === door;
            clearTimers();
            setRevealed(false);
            if (doorHadFocus) {
                ignoreNextFocus = true;
                logo.focus();
            }
        }
    });
});
