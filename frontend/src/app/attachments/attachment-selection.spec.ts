import {
  SelectedAttachment,
  buildCompletionAttachmentInputs,
  collectPathAttachmentRefs,
  hasPendingAttachments,
} from './attachment-selection';

const base: SelectedAttachment = {
  localId: 'l1',
  requestId: 'r1',
  conversationId: 'conv1',
  fileName: 'notes.txt',
  sizeBytes: 10,
  mimeType: 'text/plain',
  processorId: 'text',
  state: 'ready',
};

const record = (id: string) => ({
  id,
  conversation: 'conv1',
  message: '',
  sizeBytes: 10,
  files: ['art-0.enc'],
  data: 'manifest',
  created: '',
  updated: '',
});

describe('buildCompletionAttachmentInputs', () => {
  it('includes only ready attachments that have a record', () => {
    const selected: SelectedAttachment[] = [
      {
        ...base,
        localId: 'a',
        state: 'ready',
        record: record('rec-a'),
        textContext: 'A',
      },
      { ...base, localId: 'b', state: 'uploading' },
      { ...base, localId: 'c', state: 'ready' }, // ready but no record yet
    ];
    const out = buildCompletionAttachmentInputs(selected);
    expect(out.attachmentIds).toEqual(['rec-a']);
    expect(out.attachmentContexts).toHaveLength(1);
    expect(out.attachmentContexts[0]).toMatchObject({
      attachmentId: 'rec-a',
      displayName: 'file-1',
      detectedMimeType: 'text/plain',
      processorId: 'text',
      textContext: 'A',
    });
  });

  it('keeps private filenames out of text and binary contexts without renaming local files', () => {
    const selected = [
      { ...base, record: record('a'), textContext: 'Summary' },
      {
        ...base,
        record: record('b'),
        fileName: 'client.pdf',
        fileContext: {
          fileName: 'client.pdf',
          mimeType: 'application/pdf',
          base64: 'AAAA',
        },
      },
    ];
    const contexts = buildCompletionAttachmentInputs(selected).attachmentContexts;
    expect(contexts.map((c) => c.displayName)).toEqual(['file-1', 'file-2']);
    expect(contexts[1].fileName).toBe('file-2.pdf');
    expect(JSON.stringify(contexts)).not.toMatch(/client|notes/);
    expect(selected[1].fileName).toBe('client.pdf');
  });

  it('omits a context entry when there is no text or image context', () => {
    const selected: SelectedAttachment[] = [
      { ...base, record: record('rec-x'), textContext: '   ' },
    ];
    const out = buildCompletionAttachmentInputs(selected);
    expect(out.attachmentIds).toEqual(['rec-x']);
    expect(out.attachmentContexts).toHaveLength(0);
  });

  it('maps an image attachment to image_base64 context', () => {
    const selected: SelectedAttachment[] = [
      {
        ...base,
        fileName: 'cat.png',
        mimeType: 'image/png',
        processorId: 'image',
        record: record('rec-img'),
        imageContext: { base64: 'AAAA', mimeType: 'image/webp', width: 10, height: 10 },
      },
    ];
    const out = buildCompletionAttachmentInputs(selected);
    expect(out.attachmentIds).toEqual(['rec-img']);
    expect(out.attachmentContexts[0]).toMatchObject({
      attachmentId: 'rec-img',
      imageBase64: 'AAAA',
      imageMimeType: 'image/webp',
    });
  });
});

describe('collectPathAttachmentRefs', () => {
  const msg = (
    recordId: string,
    attachments?: { kind: string; attachment_id?: string }[],
  ) => ({
    record_id: recordId,
    decryptedData: { attachments },
  });

  it('collects user_upload refs from the path, deduped and sender-attributed', () => {
    const refs = collectPathAttachmentRefs([
      msg('m0', [{ kind: 'user_upload', attachment_id: 'a1' }]),
      msg('m1'), // assistant reply, no attachments
      msg('m2', [{ kind: 'user_upload', attachment_id: 'a1' }]), // same file referenced again
    ]);
    expect(refs).toEqual([{ attachmentId: 'a1', messageId: 'm0' }]);
  });

  it('excludes the current selection ids (so they are not sent twice)', () => {
    const refs = collectPathAttachmentRefs(
      [msg('m0', [{ kind: 'user_upload', attachment_id: 'a1' }])],
      new Set(['a1']),
    );
    expect(refs).toEqual([]);
  });

  it('skips attachments on messages folded into a compaction summary', () => {
    const refs = collectPathAttachmentRefs(
      [
        msg('m0', [{ kind: 'user_upload', attachment_id: 'a1' }]), // compacted
        msg('m2', [{ kind: 'user_upload', attachment_id: 'a2' }]), // still live
      ],
      new Set(),
      new Set(['m0']),
    );
    expect(refs).toEqual([{ attachmentId: 'a2', messageId: 'm2' }]);
  });

  it('ignores generated images and entries without an id', () => {
    const refs = collectPathAttachmentRefs([
      msg('m0', [
        { kind: 'generated_image', attachment_id: 'img1' },
        { kind: 'user_upload' },
      ]),
    ]);
    expect(refs).toEqual([]);
  });
});

describe('hasPendingAttachments', () => {
  it('is true while any attachment is not terminal', () => {
    expect(hasPendingAttachments([{ ...base, state: 'uploading' }])).toBe(true);
    expect(hasPendingAttachments([{ ...base, state: 'ready' }])).toBe(false);
    expect(
      hasPendingAttachments([
        { ...base, state: 'ready' },
        { ...base, state: 'failed' },
      ]),
    ).toBe(false);
  });
});
