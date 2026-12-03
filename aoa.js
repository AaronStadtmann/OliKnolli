document.addEventListener('DOMContentLoaded', function () {
    'use strict';

    const hasGsap = Boolean(window.gsap);
    const hasScrollTrigger = Boolean(window.ScrollTrigger);
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (!hasGsap) {
        console.error('GSAP konnte nicht geladen werden. Die OliKnolli-Seite bleibt ohne Animationen bedienbar.');
    } else if (hasScrollTrigger) {
        gsap.registerPlugin(ScrollTrigger);
    } else {
        console.error('GSAP ScrollTrigger konnte nicht geladen werden. Scroll-Animationen sind deaktiviert.');
    }

    function addReverseInteraction(element) {
        if (!hasGsap || reduceMotion) {
            return;
        }

        const timeline = gsap.timeline({ paused: true })
            .to(element, { filter: 'brightness(1.12)', duration: 0.18, ease: 'power2.out' });

        element.addEventListener('pointerenter', function () {
            timeline.play();
        });
        element.addEventListener('pointerleave', function () {
            timeline.reverse();
        });
        element.addEventListener('focus', function () {
            timeline.play();
        });
        element.addEventListener('blur', function () {
            timeline.reverse();
        });
    }

    const menuToggle = document.querySelector('.aoa-menu-toggle');
    const menu = document.querySelector('.aoa-menu');

    if (menuToggle && menu) {
        const panels = Array.from(menu.querySelectorAll('.aoa-menu-panel'));
        const links = Array.from(menu.querySelectorAll('.aoa-menu-links a, .aoa-menu-contact, .aoa-menu-panel-footer a'));
        const iconLines = Array.from(menuToggle.querySelectorAll('.aoa-menu-icon path'));
        const menuLabel = menuToggle.querySelector('.aoa-menu-label');
        const menuTimeline = hasGsap ? gsap.timeline({ paused: true }) : null;
        const exitOffsets = [120, 135, 150];

        function setMenuOpen(isOpen) {
            menuToggle.setAttribute('aria-expanded', String(isOpen));
            menuToggle.setAttribute('aria-label', isOpen ? 'Menü schliessen' : 'Menü öffnen');
            menuLabel.textContent = isOpen ? 'Schliessen' : 'Menü';

            if (isOpen) {
                menu.hidden = false;
                menu.inert = false;
                menu.setAttribute('aria-hidden', 'false');
                document.body.classList.add('aoa-menu-active');
            }

            if (!hasGsap || reduceMotion || document.hidden) {
                if (hasGsap) {
                    gsap.set([...panels, ...links, ...iconLines], { clearProps: 'all' });
                    if (isOpen) {
                        gsap.set(iconLines[0], { y: 7, rotation: 45 });
                        gsap.set(iconLines[1], { scaleX: 0, autoAlpha: 0 });
                        gsap.set(iconLines[2], { y: -7, rotation: -45 });
                    }
                }
                if (!isOpen) {
                    menu.hidden = true;
                    menu.inert = true;
                    menu.setAttribute('aria-hidden', 'true');
                    document.body.classList.remove('aoa-menu-active');
                    menuToggle.focus();
                }
                return;
            }

            menuTimeline.clear();
            menuTimeline.eventCallback('onComplete', null);
            menuTimeline.eventCallback('onReverseComplete', null);

            if (isOpen) {
                panels.forEach(function (panel, index) {
                    menuTimeline.fromTo(panel, {
                        yPercent: index === 2 ? 125 : -115,
                        rotation: index === 1 ? 5 : -3,
                        autoAlpha: 0
                    }, {
                        yPercent: 0,
                        rotation: 0,
                        autoAlpha: 1,
                        duration: 0.72,
                        ease: 'power4.out'
                    }, index * 0.1);
                });
                menuTimeline.fromTo(links, {
                    y: 28,
                    autoAlpha: 0
                }, {
                    y: 0,
                    autoAlpha: 1,
                    duration: 0.42,
                    stagger: 0.045,
                    ease: 'power3.out'
                }, 0.25);
                menuTimeline.to(iconLines[0], { y: 7, rotation: 45, duration: 0.25, ease: 'power2.out' }, 0);
                menuTimeline.to(iconLines[1], { scaleX: 0, autoAlpha: 0, duration: 0.16, ease: 'power2.out' }, 0);
                menuTimeline.to(iconLines[2], { y: -7, rotation: -45, duration: 0.25, ease: 'power2.out' }, 0);
                menuTimeline.play(0);
                return;
            }

            menuTimeline.to(links, {
                y: -18,
                autoAlpha: 0,
                duration: 0.2,
                stagger: 0.018,
                ease: 'power2.in'
            }, 0);
            panels.forEach(function (panel, index) {
                menuTimeline.to(panel, {
                    yPercent: exitOffsets[index],
                    rotation: gsap.utils.random(-7, 7),
                    autoAlpha: 0,
                    duration: 0.62,
                    ease: 'power3.in'
                }, 0.08 + index * 0.07);
            });
            menuTimeline.to(iconLines[0], { y: 0, rotation: 0, duration: 0.24, ease: 'power2.out' }, 0);
            menuTimeline.to(iconLines[1], { scaleX: 1, autoAlpha: 1, duration: 0.2, ease: 'power2.out' }, 0);
            menuTimeline.to(iconLines[2], { y: 0, rotation: 0, duration: 0.24, ease: 'power2.out' }, 0);
            menuTimeline.eventCallback('onComplete', function () {
                menu.hidden = true;
                menu.inert = true;
                menu.setAttribute('aria-hidden', 'true');
                document.body.classList.remove('aoa-menu-active');
                gsap.set([...panels, ...links, ...iconLines], { clearProps: 'all' });
                menuToggle.focus();
            });
            menuTimeline.play(0);
        }

        menuToggle.addEventListener('click', function () {
            setMenuOpen(menuToggle.getAttribute('aria-expanded') !== 'true');
        });

        menu.addEventListener('click', function (event) {
            if (event.target.closest('a')) {
                setMenuOpen(false);
            }
        });

        document.addEventListener('keydown', function (event) {
            if (event.key === 'Escape' && menuToggle.getAttribute('aria-expanded') === 'true') {
                setMenuOpen(false);
            }
        });
    }

    document.querySelectorAll('.aoa-button, .aoa-menu-toggle').forEach(addReverseInteraction);

    const productSlider = document.querySelector('[data-product-slider]');
    if (productSlider) {
        const productSlides = Array.from(productSlider.querySelectorAll('.aoa-product-slide'));
        const paginationButtons = Array.from(productSlider.querySelectorAll('[data-product-index]'));
        const previousButton = productSlider.querySelector('[data-product-previous]');
        const nextButton = productSlider.querySelector('[data-product-next]');
        const slideStatus = productSlider.querySelector('[data-product-status]');
        let activeProductIndex = Math.max(0, productSlides.findIndex(slide => slide.classList.contains('is-active')));
        let slideTimeline = null;

        function updateProductControls() {
            paginationButtons.forEach(function (button, index) {
                button.setAttribute('aria-current', String(index === activeProductIndex));
            });
            slideStatus.textContent = `${String(activeProductIndex + 1).padStart(2, '0')} / ${String(productSlides.length).padStart(2, '0')}`;
        }

        function normalizeProductSlides() {
            productSlides.forEach(function (slide, index) {
                const isActive = index === activeProductIndex;
                slide.classList.toggle('is-active', isActive);
                slide.setAttribute('aria-hidden', String(!isActive));
                slide.inert = !isActive;
                if (hasGsap) {
                    gsap.set(slide, { clearProps: 'all' });
                }
            });
        }

        function showProduct(index, direction) {
            const nextIndex = (index + productSlides.length) % productSlides.length;
            if (nextIndex === activeProductIndex) {
                return;
            }

            if (slideTimeline) {
                slideTimeline.kill();
                slideTimeline = null;
            }

            normalizeProductSlides();
            const previousIndex = activeProductIndex;
            const previousSlide = productSlides[previousIndex];
            const nextSlide = productSlides[nextIndex];
            activeProductIndex = nextIndex;
            nextSlide.classList.add('is-active');
            nextSlide.setAttribute('aria-hidden', 'false');
            nextSlide.inert = false;
            updateProductControls();

            if (!hasGsap || reduceMotion || document.hidden) {
                normalizeProductSlides();
                return;
            }

            previousSlide.setAttribute('aria-hidden', 'true');
            previousSlide.inert = true;
            slideTimeline = gsap.timeline({
                onComplete: function () {
                    previousSlide.classList.remove('is-active');
                    previousSlide.setAttribute('aria-hidden', 'true');
                    previousSlide.inert = true;
                    gsap.set([previousSlide, nextSlide], { clearProps: 'all' });
                    slideTimeline = null;
                }
            });
            slideTimeline.to(previousSlide, {
                xPercent: direction * -36,
                autoAlpha: 0,
                duration: 0.42,
                ease: 'power3.inOut'
            }, 0);
            slideTimeline.fromTo(nextSlide, {
                xPercent: direction * 36,
                autoAlpha: 0
            }, {
                xPercent: 0,
                autoAlpha: 1,
                duration: 0.55,
                ease: 'power3.out'
            }, 0.04);
        }

        productSlides.forEach(function (slide, index) {
            const isActive = index === activeProductIndex;
            slide.setAttribute('aria-hidden', String(!isActive));
            slide.inert = !isActive;
        });
        updateProductControls();

        previousButton.addEventListener('click', function () {
            showProduct(activeProductIndex - 1, -1);
        });
        nextButton.addEventListener('click', function () {
            showProduct(activeProductIndex + 1, 1);
        });
        paginationButtons.forEach(function (button, index) {
            button.addEventListener('click', function () {
                showProduct(index, index > activeProductIndex ? 1 : -1);
            });
        });
        productSlider.addEventListener('keydown', function (event) {
            if (event.target.closest('button')) {
                return;
            }
            if (event.key === 'ArrowRight') {
                event.preventDefault();
                showProduct(activeProductIndex + 1, 1);
            } else if (event.key === 'ArrowLeft') {
                event.preventDefault();
                showProduct(activeProductIndex - 1, -1);
            } else if (event.key === 'Home') {
                event.preventDefault();
                showProduct(0, -1);
            } else if (event.key === 'End') {
                event.preventDefault();
                showProduct(productSlides.length - 1, 1);
            }
        });
    }

    const tiltLogo = document.querySelector('[data-tilt]');
    if (tiltLogo && hasGsap && !reduceMotion && window.matchMedia('(pointer: fine)').matches) {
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

    const beforeAfter = document.querySelector('[data-image-mask]');
    if (beforeAfter && hasGsap && hasScrollTrigger && !reduceMotion) {
        gsap.to(beforeAfter, {
            clipPath: 'inset(0 0% 0 0%)',
            duration: 0.9,
            ease: 'power2.out',
            scrollTrigger: {
                trigger: beforeAfter,
                start: 'top 80%',
                once: true
            }
        });
    }

    const footer = document.querySelector('.aoa-footer');
    if (footer && hasGsap && hasScrollTrigger && !reduceMotion) {
        gsap.from(footer, {
            y: 36,
            duration: 0.8,
            ease: 'bounce.out',
            scrollTrigger: {
                trigger: footer,
                start: 'top 95%',
                once: true
            }
        });
    }

    const applicationShell = document.querySelector('#application-form-shell');
    const applicationToggle = document.querySelector('#toggle-application-form');
    if (applicationShell && applicationToggle) {
        applicationShell.querySelectorAll('input, select, textarea, button').forEach(function (input) {
            input.disabled = true;
        });

        applicationToggle.addEventListener('click', function () {
            const isOpen = applicationToggle.getAttribute('aria-expanded') === 'true';
            applicationToggle.setAttribute('aria-expanded', String(!isOpen));
            applicationShell.setAttribute('aria-hidden', String(isOpen));
            applicationShell.classList.toggle('is-open', !isOpen);
            applicationShell.parentElement.classList.toggle('is-open', !isOpen);
            applicationShell.querySelectorAll('input, select, textarea, button').forEach(function (input) {
                input.disabled = isOpen;
            });

            if (!isOpen) {
                window.setTimeout(function () {
                    document.querySelector('#application-last-name').focus();
                }, 700);
            }
        });

        const birthdate = document.querySelector('#application-birthdate');
        if (birthdate) {
            const now = new Date();
            birthdate.max = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().split('T')[0];
        }

        const contactMethod = document.querySelector('#application-contact-method');
        const emailWrap = document.querySelector('#application-email-wrap');
        const email = document.querySelector('#application-email');
        function updateEmailRequirement() {
            const emailRequired = contactMethod.value === 'email';
            email.required = emailRequired;
            emailWrap.hidden = !emailRequired;
        }
        contactMethod.addEventListener('change', updateEmailRequirement);
        updateEmailRequirement();

        document.querySelector('#application-form').addEventListener('submit', function (event) {
            event.preventDefault();
            if (!this.checkValidity()) {
                this.reportValidity();
                return;
            }

            const photo = document.querySelector('#application-photo').files[0];
            if (photo && !['image/jpeg', 'image/png'].includes(photo.type)) {
                document.querySelector('#application-status').textContent = 'Bitte lade ein JPEG- oder PNG-Bild hoch.';
                return;
            }
            document.querySelector('#application-status').textContent = 'Bewerbung ist vollständig und gültig ausgefüllt.';
        });
    }
});
