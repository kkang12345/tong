const header = document.querySelector('.site-header');
const refreshHeader = () => header.classList.toggle('scrolled', window.scrollY > 8);
refreshHeader();
window.addEventListener('scroll', refreshHeader, { passive: true });

const photo = document.querySelector('#hero-photo');
const heroMedia = document.querySelector('#hero-bg');
function refreshPhoto() {
  heroMedia.hidden = photo.naturalWidth === 0;
}
photo.addEventListener('load', refreshPhoto);
photo.addEventListener('error', refreshPhoto);
if (photo.complete) refreshPhoto();

const photoScenes = document.querySelectorAll('.photo-scene');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const hero = document.querySelector('.hero');
const colorBends = hero.querySelector('.hero-color-bends');
const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');

if ('IntersectionObserver' in window) {
  const bendVisibility = new IntersectionObserver(([entry]) => {
    hero.classList.toggle('is-bending', entry.isIntersecting);
  });
  bendVisibility.observe(hero);
} else {
  hero.classList.add('is-bending');
}

hero.addEventListener('pointermove', (event) => {
  if (!finePointer.matches || reducedMotion.matches) return;
  const bounds = hero.getBoundingClientRect();
  colorBends.style.setProperty('--bend-x', `${(event.clientX - bounds.left - bounds.width / 2) * 0.035}px`);
  colorBends.style.setProperty('--bend-y', `${(event.clientY - bounds.top - bounds.height / 2) * 0.035}px`);
}, { passive: true });
hero.addEventListener('pointerleave', () => {
  colorBends.style.removeProperty('--bend-x');
  colorBends.style.removeProperty('--bend-y');
});

let photoFrame = 0;

function positionScenes() {
  photoFrame = 0;
  const viewportHeight = window.innerHeight;
  for (const scene of photoScenes) {
    const bounds = scene.getBoundingClientRect();
    if (bounds.bottom <= 0 || bounds.top >= viewportHeight) continue;
    const progress = (viewportHeight - bounds.top) / (viewportHeight + bounds.height);
    scene.style.setProperty('--photo-offset', `${(progress - 0.5) * 48}px`);
  }
}

function scheduleSceneMotion() {
  if (!reducedMotion.matches && !photoFrame) {
    photoFrame = window.requestAnimationFrame(positionScenes);
  }
}

window.addEventListener('scroll', scheduleSceneMotion, { passive: true });
window.addEventListener('resize', scheduleSceneMotion);
reducedMotion.addEventListener('change', scheduleSceneMotion);
scheduleSceneMotion();

const storageNotice = document.querySelector('#checklist-help');
storageNotice.textContent = '확인한 항목에 표시하세요. 체크 상태는 이 브라우저에 저장됩니다.';
for (const checkbox of document.querySelectorAll('.checklist input')) {
  const key = `tongin-moving-checklist:${checkbox.id}`;
  try {
    checkbox.checked = localStorage.getItem(key) === 'yes';
  } catch {
    storageNotice.textContent = '확인한 항목에 표시하세요. 이 브라우저에서는 새로 열면 체크 표시가 초기화됩니다.';
  }
  checkbox.addEventListener('change', () => {
    try {
      localStorage.setItem(key, checkbox.checked ? 'yes' : 'no');
    } catch {
      storageNotice.textContent = '확인한 항목에 표시하세요. 이 브라우저에서는 새로 열면 체크 표시가 초기화됩니다.';
    }
  });
}

if ('IntersectionObserver' in window && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.classList.add('revealed');
        observer.unobserve(entry.target);
      }
    }
  }, { threshold: 0.4 });
  observer.observe(document.querySelector('.footer-brand'));
}
