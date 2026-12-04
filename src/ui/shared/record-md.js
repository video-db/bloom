// Bloom is now Record.md: the card in the tray panel and at the top of Home. It appears once
// Record.md is published; Later hides it until Bloom next opens.
const TITLE = 'Bloom is now Record.md';

const actions = (first) =>
  /* HTML */ `<div class="record-md-actions">
    ${first}<button class="btn sm quiet" data-ui="later-record-md">Later</button>
  </div>`;

const bodies = {
  offered: () =>
    /* HTML */ `<p class="record-md-line">
        Same recordings, new name and new features. Install it once; you’ll
        allow screen recording and the microphone again and sign in.
      </p>
      ${actions(
        '<button class="btn sm pri" data-ui="install-record-md">Install Record.md</button>',
      )}`,
  waiting: () =>
    /* HTML */ `<p class="record-md-line" role="status">
      Record.md will install when this recording is done.
    </p>`,
  installing: () =>
    /* HTML */ `<p class="record-md-line" role="status">
      Installing Record.md…
    </p>`,
  failed: () =>
    /* HTML */ `<p class="record-md-line" role="alert">
        Record.md could not be installed. Download it from
        artifacts.videodb.io/record.md.
      </p>
      ${actions(
        '<button class="btn sm" data-ui="download-record-md">Download Record.md</button>',
      )}`,
};

export function recordMdCard(s) {
  const body = bodies[s.recordMd?.state];
  if (!body) return '';
  return /* HTML */ `<section class="record-md" aria-label="${TITLE}">
    <b class="record-md-title">${TITLE}</b>${body()}
  </section>`;
}
