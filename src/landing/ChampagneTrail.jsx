import { useEffect, useRef } from 'react';

const eligiblePointer = '(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)';
const lifetime = 390;
const capacity = 38;

export default function ChampagneTrail() {
  const canvasRef = useRef(null);

  useEffect(() => {
    const media = window.matchMedia(eligiblePointer);
    const canvas = canvasRef.current;
    const context = canvas.getContext('2d');
    if (!context) return;
    const particles = [];
    let frame = 0;
    let width = 0;
    let height = 0;
    let lastParticle = null;

    function clear() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      lastParticle = null;
      particles.length = 0;
      context.clearRect(0, 0, width, height);
    }

    function resize() {
      if (!media.matches) return;
      clear();
      const scale = Math.min(devicePixelRatio || 1, 1.5);
      width = innerWidth;
      height = innerHeight;
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      context.setTransform(scale, 0, 0, scale, 0, 0);
    }

    function draw(now) {
      frame = 0;
      context.clearRect(0, 0, width, height);
      for (let index = particles.length - 1; index >= 0; index -= 1) {
        const particle = particles[index];
        const age = Math.max(0, (now - particle.time) / lifetime);
        if (age >= 1) {
          particles.splice(index, 1);
          continue;
        }
        const opacity = (1 - age) ** 2 * particle.opacity;
        const x = particle.x + particle.drift * age;
        const y = particle.y + 6 * age;
        context.fillStyle = 'rgba(231, 206, 153,' + opacity + ')';
        context.fillRect(x, y, particle.size, particle.size);
        if (particle.glint) {
          context.fillStyle = 'rgba(250, 229, 186,' + opacity * 0.42 + ')';
          context.fillRect(x - 1, y + .4, particle.size + 2, .55);
        }
      }
      if (particles.length) frame = requestAnimationFrame(draw);
    }

    function follow(event) {
      if (!media.matches || document.hidden || event.pointerType !== 'mouse') return;
      const { clientX: x, clientY: y } = event;
      const now = performance.now();
      if (lastParticle && (now - lastParticle.time < 25 || Math.hypot(x - lastParticle.x, y - lastParticle.y) < 9)) return;
      lastParticle = { x, y, time: now };
      if (particles.length === capacity) particles.shift();
      particles.push({
        x: x + (Math.random() - .5) * 6,
        y: y + (Math.random() - .5) * 6,
        time: now,
        drift: (Math.random() - .5) * 5,
        size: .8 + Math.random() * 1.15,
        opacity: .19 + Math.random() * .25,
        glint: Math.random() < .21,
      });
      if (!frame) frame = requestAnimationFrame(draw);
    }

    function update() {
      if (!media.matches || document.hidden) clear();
      else resize();
    }

    media.addEventListener('change', update);
    document.addEventListener('visibilitychange', update);
    window.addEventListener('resize', resize);
    window.addEventListener('pointermove', follow, { passive: true });
    update();
    return () => {
      clear();
      media.removeEventListener('change', update);
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', follow);
    };
  }, []);

  return <canvas className="landing-champagne-trail" ref={canvasRef} aria-hidden="true" />;
}
