import { useEffect, useRef, useState } from 'react';
import {
  Activity, ArrowDown, ArrowRight, ArrowUpRight, Check, CircleDot, FileCheck2,
  Fingerprint, GitCompareArrows, Layers3, Menu, Route, ScanSearch, Send, X,
} from 'lucide-react';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { brand } from '../brand.mjs';
import { documentationPath } from '../routes.mjs';
import ChampagneTrail from './ChampagneTrail.jsx';
import BrandMark from '../components/BrandMark.jsx';
import LedgerVisual from './LedgerVisual.jsx';
import './landing.css';

const sections = [
  ['workflow', 'Workflow'], ['product', 'Product'], ['capabilities', 'Agents'], ['guide', 'Guide'],
];

const chapters = [
  { title: 'Fragmentation', label: 'Separate the sources', Icon: Layers3, line: 'Two records diverge.', text: 'Compare the purchase register with GSTR-2B to surface missing invoices, timing differences and disputed amounts.', left: 'Purchase register', right: 'GSTR-2B statement' },
  { title: 'Investigation', label: 'Trace the difference', Icon: ScanSearch, line: 'Follow the evidence.', text: 'Inspect source rows, filing periods and amounts on the invoice case. The case history records what was checked and what the evidence supports.', left: 'Invoice evidence', right: 'Investigation trace' },
  { title: 'Reconciliation', label: 'Close with evidence', Icon: GitCompareArrows, line: 'Bring the records together.', text: 'Recheck the latest evidence before CA sign-off. The Firm Close Board brings coverage, open cases and signed working papers into the same review.', left: 'Reviewed evidence', right: 'Signed working paper' },
];

const invoices = [
  ['INV-2026-001', 'Missing in GSTR-2B', 'Critical', '₹90,000'],
  ['TCS-99812', 'Missing in GSTR-2B', 'Critical', '₹54,000'],
  ['INF-8871', 'Amount mismatch', 'High', '₹36,000'],
];

const steps = [
  { title: 'Detect a discrepancy', Icon: Activity, label: 'Ledger exception', field: 'Match status', value: 'Missing in GSTR-2B', detail: 'A purchase register invoice has no matching row in the scoped statement.' },
  { title: 'Inspect scoped evidence', Icon: ScanSearch, label: 'Read-only tools', field: 'Tool', value: 'Inspect statement', detail: 'The investigation checks statement coverage and compares the invoice against the available source rows.' },
  { title: 'Record steps and provenance', Icon: Fingerprint, label: 'Investigation record', field: 'Provenance', value: 'Scripted demo', detail: 'Each step records its tool, result and provenance. This illustrative run uses the scripted planner.' },
  { title: 'Propose an action', Icon: Route, label: 'Proposed action', field: 'Recommendation', value: 'Prepare vendor outreach', detail: 'The agent can propose outreach for review. The decision and approval remain with the CA.' },
  { title: 'Obtain CA approval', Icon: FileCheck2, label: 'Human approval', field: 'Approval required', value: 'Exact message and reminder', detail: 'A CA reviews the exact outreach and reminder before the messages can be queued.' },
  { title: 'Process simulated outreach', Icon: Send, label: 'Simulated mailbox', field: 'Delivery', value: 'Fixture mailbox only', detail: 'The public demo processes approved outreach in a simulated mailbox.' },
  { title: 'Preserve the resolution trail', Icon: Check, label: 'Signed working paper', field: 'Audit history', value: 'Evidence, decisions and trace', detail: 'The signed close pack can preserve the investigation steps and the decisions behind the final review.' },
];

function LaunchLink({ className = '' }) {
  return <a className={'landing-action ' + className} href="/sign-in">Launch Workspace <ArrowUpRight size={17} aria-hidden="true" /></a>;
}

function LandingNav() {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(null);
  const trigger = useRef(null);
  const header = useRef(null);

  useEffect(() => {
    const targets = sections.map(([id]) => document.getElementById(id));
    let frame = 0;
    function update() {
      frame = 0;
      header.current?.toggleAttribute('data-scrolled', window.scrollY > 24);
      const readingLine = Math.max(window.innerHeight * .28, 120);
      let current = null;
      targets.forEach((element, index) => {
        if (element?.getBoundingClientRect().top <= readingLine) current = sections[index][0];
      });
      if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2) current = sections.at(-1)[0];
      setActive(current);
    }
    function requestUpdate() { if (!frame) frame = window.requestAnimationFrame(update); }
    window.addEventListener('scroll', requestUpdate, { passive: true });
    window.addEventListener('resize', requestUpdate);
    window.addEventListener('hashchange', requestUpdate);
    update();
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', requestUpdate);
      window.removeEventListener('resize', requestUpdate);
      window.removeEventListener('hashchange', requestUpdate);
    };
  }, []);

  function closeMenu() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  return (
    <header ref={header} className="landing-header" onKeyDown={event => {
      if (open && event.key === 'Escape') { event.preventDefault(); closeMenu(); }
    }}>
      <div className="landing-wrap landing-nav">
        <a className="landing-wordmark" href="/" onClick={event => {
          if (open) closeMenu();
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          if (window.location.pathname === '/') {
            event.preventDefault();
            if (window.location.hash) {
              window.history.pushState(null, '', '/');
              setActive(null);
            }
            document.getElementById('top')?.scrollIntoView();
          }
        }}>
          <BrandMark shortName={brand.shortName} /> {brand.name}
        </a>
        <nav id="landing-navigation" aria-label="Public navigation" className="landing-nav-links" data-open={open}>
          {sections.map(([id, text]) => <a key={id} href={'#' + id} aria-current={active === id ? 'location' : undefined}
            onClick={() => { if (open) closeMenu(); }}>{text}</a>)}
        </nav>
        <LaunchLink className="landing-nav-launch" />
        <button ref={trigger} className="df-icon-button landing-menu" type="button"
          aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} aria-controls="landing-navigation"
          onClick={() => setOpen(value => !value)}>
          {open ? <X size={21} aria-hidden="true" /> : <Menu size={21} aria-hidden="true" />}
        </button>
      </div>
    </header>
  );
}

function Filament({ main }) {
  const svg = useRef(null);
  const track = useRef(null);
  const progress = useRef(null);
  const branches = useRef(null);

  useEffect(() => {
    const page = main.current;
    const update = () => {
      const bounds = page.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      const points = [...page.querySelectorAll('[data-filament]')].map(element => {
        const box = element.getBoundingClientRect();
        return [Math.round(box.x - bounds.x), Math.round(box.y - bounds.y)];
      });
      const curve = points.reduce((path, [x, y], index) => {
        if (index === 0) return 'M ' + x + ' ' + y;
        const [previousX, previousY] = points[index - 1];
        const bend = (y - previousY) * .50;
        return path + ' C ' + previousX + ' ' + (previousY + bend) + ' ' + x + ' ' + (y - bend) + ' ' + x + ' ' + y;
      }, '');
      svg.current.setAttribute('viewBox', '0 0 ' + bounds.width + ' ' + bounds.height);
      track.current.setAttribute('d', curve);
      progress.current.setAttribute('d', curve);
      branches.current.setAttribute('d', [2, 4, 6].map(index => {
        const [x, y] = points[index];
        const end = x + Math.min(96, bounds.width * .13);
        return 'M ' + x + ' ' + y + ' Q ' + x + ' ' + (y + 26) + ' ' + end + ' ' + (y + 54);
      }).join(' '));
    };
    const observer = new ResizeObserver(update);
    observer.observe(page);
    update();
    return () => observer.disconnect();
  }, [main]);

  return <svg className="landing-filament" ref={svg} aria-hidden="true">
    <path ref={track} className="landing-filament-track" />
    <path ref={branches} className="landing-filament-branches" />
    <path ref={progress} className="landing-filament-live" pathLength="1" />
  </svg>;
}

function Story({ story, motion }) {
  return (
    <div className="landing-wrap landing-story" ref={story} data-phase="0">
      <div className="landing-story-copy">
        <section className="landing-hero" aria-labelledby="hero-title">
          <i className="landing-anchor landing-anchor-hero" data-filament aria-hidden="true" />
          <p className="landing-kicker"><span /> {brand.category}</p>
          <h1 id="hero-title">
            <span className="landing-mask"><span data-enter>Where complexity</span></span>
            <span className="landing-mask"><em data-enter>becomes clarity.</em></span>
          </h1>
          <p className="landing-hero-description" data-hero-support>{brand.description}</p>
          <div className="landing-hero-actions" data-hero-support>
            <LaunchLink />
            <a className="landing-text-link" href="#workflow">Explore the workflow <ArrowDown size={15} aria-hidden="true" /></a>
          </div>
        </section>
        <section id="workflow" className="landing-chapters" aria-labelledby="workflow-title">
          <div className="landing-chapter-intro" data-reveal>
            <p className="landing-kicker">The reconciliation study</p>
            <h2 id="workflow-title">Two records.<br /><em>One review.</em></h2>
          </div>
          {chapters.map(({ title, label, line, text, Icon, left, right }, index) => (
            <article id={title.toLowerCase()} className="landing-chapter" data-chapter={index} key={title}>
              {index === chapters.length - 1 && <span id="resolution" aria-hidden="true" />}
              <i className="landing-anchor" data-filament aria-hidden="true" />
              <div className="landing-chapter-copy" data-reveal>
                <p className="landing-kicker"><Icon size={16} aria-hidden="true" /> {label}</p>
                <h3>{title}<em>{line}</em></h3>
                <p>{text}</p>
                <div className="landing-signal"><span>{left}</span><ArrowRight size={14} aria-hidden="true" /><span>{right}</span></div>
              </div>
            </article>
          ))}
        </section>
      </div>
      <LedgerVisual motion={motion} chapters={chapters} />
    </div>
  );
}

function ProductShowcase() {
  return (
    <section id="product" className="landing-section landing-product" aria-labelledby="product-title">
      <i className="landing-anchor" data-filament aria-hidden="true" />
      <div className="landing-wrap">
        <div className="landing-section-heading landing-product-heading" data-reveal>
          <div><p className="landing-kicker">Financial intelligence</p><h2 id="product-title">See the exposure.<br /><em>Trace the cause.</em></h2></div>
          <p>Move from ITC exposure to the invoice, the evidence behind it and the decisions that close the period.</p>
        </div>
        <div className="landing-product-composition">
          <article className="landing-preview landing-exposure" data-product-piece>
            <header><h3>ITC at risk</h3><Activity size={17} aria-hidden="true" /></header>
            <p className="landing-figure">₹1,80,000</p>
            <p className="landing-preview-meta">Exposure across the three illustrated exceptions</p>
            <div className="landing-risk-plot" role="img" aria-label="Of the illustrated exposure, ₹1,44,000 is critical and ₹36,000 is high risk.">
              <span /><span />
            </div>
            <p className="landing-chart-key"><span>Critical · ₹1,44,000</span><span>High · ₹36,000</span></p>
          </article>
          <article className="landing-preview landing-ledger" data-product-piece>
            <header><div><p className="landing-kicker">Synthetic preview</p><h3>GST Reconciliation Ledger</h3></div><Layers3 size={18} aria-hidden="true" /></header>
            <table>
              <caption className="sr-only">Illustrative synthetic reconciliation entries</caption>
              <thead><tr><th scope="col">Invoice</th><th scope="col">Exception</th><th scope="col">Risk</th><th scope="col">ITC at risk</th></tr></thead>
              <tbody>{invoices.map(([id, status, risk, amount]) => (
                <tr key={id}><th scope="row">{id}</th><td>{status}</td><td><span className="landing-risk" data-risk={risk}>{risk}</span></td><td>{amount}</td></tr>
              ))}</tbody>
            </table>
          </article>
          <article className="landing-preview landing-close-preview" data-product-piece>
            <header><h3>Firm Close Board</h3><CircleDot size={16} aria-hidden="true" /></header>
            <p><span className="landing-close-dot" /> Missing GSTR-2B statement</p>
            <p><span className="landing-close-dot" /> Internal preparer review</p>
            <p><span className="landing-close-dot" /> Vendor follow-up needs approval</p>
          </article>
        </div>
        <p className="landing-preview-disclaimer">Illustrative synthetic previews. Explore the workspace for the live demo fixtures.</p>
      </div>
    </section>
  );
}

function AgentWorkflow() {
  const [selected, setSelected] = useState(2);
  const step = steps[selected];
  const Icon = step.Icon;
  return (
    <section id="capabilities" className="landing-section landing-capabilities" aria-labelledby="agent-title">
      <i className="landing-anchor" data-filament aria-hidden="true" />
      <i className="landing-anchor landing-anchor-agent-exit" data-filament aria-hidden="true" />
      <div className="landing-wrap">
        <div className="landing-section-heading landing-agent-heading" data-reveal>
          <p className="landing-kicker">Agent-assisted investigation</p>
          <h2 id="agent-title">A visible line<br /> <em>of evidence.</em></h2>
          <p>Follow a synthetic case from detection to sign-off. The agent inspects and proposes. A CA approves outreach and signs the resolution.</p>
        </div>
        <div className="landing-agent-grid">
          <ol className="landing-agent-steps" aria-label="Illustrative investigation workflow">
            {steps.map(({ title, Icon: StepIcon }, index) => (
              <li key={title} data-agent-step>
                <button type="button" aria-controls="landing-agent-evidence" aria-pressed={selected === index} onClick={() => setSelected(index)}>
                  <span className="landing-node"><StepIcon size={16} aria-hidden="true" /></span>
                  {title}<ArrowRight className="landing-node-arrow" size={15} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ol>
          <article id="landing-agent-evidence" className="landing-evidence" aria-live="polite">
            <div key={selected} className="landing-evidence-content">
            <header><p className="landing-kicker">{step.label}</p><Icon size={21} aria-hidden="true" /></header>
            <h3>{step.title}</h3>
            <p>{step.detail}</p>
            <dl><div><dt>Case</dt><dd>INV-2026-001</dd></div><div><dt>{step.field}</dt><dd>{step.value}</dd></div></dl>
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}

function GettingStarted() {
  return (
    <section id="guide" className="landing-section landing-guide" aria-labelledby="guide-title">
      <i className="landing-anchor landing-anchor-guide-entry" data-filament aria-hidden="true" />
      <i className="landing-anchor landing-anchor-guide-end" data-filament aria-hidden="true" />
      <div className="landing-wrap landing-closing" data-reveal>
        <p className="landing-kicker">Start with a synthetic workspace</p>
        <h2 id="guide-title">Bring the evidence<br /><em>into focus.</em></h2>
        <p>Review a seeded period, follow an exception, or open the Firm Close Board. Use only synthetic records in the public demo.</p>
        <LaunchLink />
        <a className="landing-text-link" href={documentationPath()}>Documentation <ArrowUpRight size={15} aria-hidden="true" /></a>
      </div>
    </section>
  );
}

export default function LandingPage() {
  const root = useRef(null);
  const main = useRef(null);
  const story = useRef(null);
  const motion = useRef({ progress: 0, pointerX: 0, pointerY: 0, redraw: null });

  useEffect(() => {
    gsap.registerPlugin(ScrollTrigger);
    const media = gsap.matchMedia(root.current);
    media.add('(prefers-reduced-motion: no-preference)', () => {
      const model = motion.current;
      const beats = gsap.utils.toArray('[data-chapter]');
      if (window.scrollY < 40) {
        gsap.timeline({ defaults: { ease: 'power3.out' } })
          .from('[data-enter]', { yPercent: 94, opacity: .08, duration: .82, stagger: .16, clearProps: 'transform,opacity' })
          .from('[data-hero-support]', { y: 16, opacity: .15, duration: .58, stagger: .1, clearProps: 'transform,opacity' }, .43);
      }
      gsap.to(model, {
        progress: 1, ease: 'none',
        onUpdate() {
          const phase = model.progress < .28 ? '0' : model.progress < .83 ? '1' : '2';
          if (story.current) story.current.dataset.phase = phase;
          model.redraw?.();
        },
        scrollTrigger: { trigger: beats[0], start: 'top 45%', endTrigger: beats[2], end: 'top 25%', scrub: .45 },
      });
      gsap.fromTo('.landing-filament-live', { strokeDashoffset: 1 }, {
        strokeDashoffset: 0, ease: 'none',
        scrollTrigger: { trigger: main.current, start: 'top bottom', end: 'bottom 65%', scrub: .38 },
      });
      gsap.utils.toArray('[data-reveal]').forEach(element => {
        const heading = element.querySelector('h2, h3');
        if (!heading) return;
        const italic = heading.querySelector('em');
        const reveal = gsap.timeline({
          scrollTrigger: { trigger: element, start: 'top 87%', once: true },
          defaults: { ease: 'power2.out', immediateRender: false, clearProps: 'transform,opacity' },
        });
        reveal.from(heading, { y: 30, opacity: .2, duration: .58 });
        if (italic) reveal.from(italic, { y: 14, opacity: .32, duration: .45 }, .14);
      });
      gsap.from('[data-product-piece]', {
        y: 48, opacity: .12, duration: .7, stagger: .125, ease: 'power3.out', immediateRender: false,
        clearProps: 'transform,opacity', scrollTrigger: { trigger: '.landing-product-composition', start: 'top 90%', once: true },
      });
      gsap.timeline({ scrollTrigger: { trigger: '.landing-agent-grid', start: 'top 89%', once: true } })
        .from('[data-agent-step]', { x: -19, opacity: .25, stagger: .074, duration: .38, immediateRender: false, clearProps: 'transform,opacity' })
        .from('.landing-evidence', { y: 22, opacity: .25, duration: .53, immediateRender: false, clearProps: 'transform,opacity' }, .18);
      gsap.fromTo('.landing-agent-steps', { '--node-flow': 0 }, {
        '--node-flow': 1, ease: 'none', scrollTrigger: { trigger: '.landing-agent-grid', start: 'top 90%', end: 'bottom 70%', scrub: .5 },
      });
      gsap.to(main.current, {
        '--ambient-shift': '7%', '--branch-phase': -22, ease: 'none',
        scrollTrigger: { trigger: main.current, start: 'top top', end: 'bottom 65%', scrub: 1.15 },
      });
      return () => {
        model.progress = 0;
        if (story.current) story.current.dataset.phase = '0';
        model.redraw?.();
      };
    });
    return () => media.revert();
  }, []);

  return (
    <div className="landing" id="top" ref={root}>
      <ChampagneTrail />
      <a className="df-skip-link" href="#landing-main">Skip to content</a>
      <LandingNav />
      <main id="landing-main" ref={main} tabIndex={-1}>
        <Filament main={main} />
        <Story story={story} motion={motion} />
        <ProductShowcase />
        <AgentWorkflow />
        <GettingStarted />
      </main>
      <footer className="landing-footer">
        <div className="landing-wrap">
          <a className="landing-wordmark" href="/"><BrandMark shortName={brand.shortName} /> {brand.name}</a>
          <nav aria-label="Footer navigation">
            {sections.map(([id, text]) => <a key={id} href={'#' + id}>{text}</a>)}
            <a href={documentationPath()}>Documentation</a>
          </nav>
          <a className="landing-text-link" href="/sign-in">Launch Workspace <ArrowRight size={16} aria-hidden="true" /></a>
        </div>
      </footer>
    </div>
  );
}
