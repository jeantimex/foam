const hints = (navigator as Navigator & { userAgentData?: { mobile: boolean } }).userAgentData;
export const isPhone =
  new URLSearchParams(location.search).get('device') === 'phone' ||
  hints?.mobile === true ||
  /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

export const levels = ['lite', 'low', 'medium', 'high', 'ultra'] as const;
export type Detail = (typeof levels)[number];

export function requestedDetail(query: URLSearchParams): Detail {
  const value = (query.get('detail') ?? query.get('details'))?.toLowerCase();
  if (value === 'full') {
    return 'ultra';
  }
  return levels.find((name) => name === value) ?? (isPhone ? 'lite' : 'medium');
}

export function changeDetail(detail: Detail, view: string): void {
  const url = new URL(location.href);
  url.searchParams.delete('details');
  url.searchParams.set('detail', detail);
  url.searchParams.set('view', view.toLowerCase());
  location.replace(url);
}

export function showLiteNotice(scene: 'Basin' | 'Glass' | 'Bubble', reason?: string): void {
  const description = {
    Basin: 'Fewer particles make the water and foam less detailed.',
    Glass: 'Fewer particles make the water and bubbles less detailed.',
    Bubble: 'Simpler bubble shapes and softer ripples help the animation run smoothly.',
  };
  const advice = isPhone
    ? 'Open this page on a computer for the full effect.'
    : 'Choose Medium or higher in settings for the full effect.';
  showQualityNotice(reason ?? [description[scene], advice].join(' '), 'You are viewing the Lite version');
}

export function showQualityNotice(message: string, title?: string): void {
  const notice = document.createElement('aside');
  notice.id = 'quality-notice';
  notice.innerHTML = `
    <span id="quality-message" role="status"></span>
    <button type="button" id="quality-close" aria-label="Dismiss quality notice">×</button>
  `;
  const text = notice.querySelector('span')!;
  if (title) {
    const heading = document.createElement('strong');
    heading.textContent = title;
    text.append(heading);
  }
  text.append(message);
  document.body.append(notice);

  const dismiss = () => {
    notice.hidden = true;
    clearTimeout(timer);
  };
  const timer = window.setTimeout(dismiss, title ? 15_000 : 9000);
  notice.querySelector('button')!.addEventListener('click', dismiss);
  document.getElementById('panel')?.addEventListener('click', dismiss, { once: true });
}
