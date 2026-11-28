/**
 * @fileoverview TipTap v3 rich-text note editor with Bold, Italic, Underline,
 * Bullet List, and Numbered List formatting controls.
 */

'use client';

import Placeholder from '@tiptap/extension-placeholder';
import Underline from '@tiptap/extension-underline';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
  Bold,
  Italic,
  List,
  ListOrdered,
  Underline as UnderlineIcon,
} from 'lucide-react';
import type { MouseEvent, ReactElement } from 'react';
import { useEffect, useRef, useState } from 'react';

import styles from './rich-text-editor.module.css';

/** Props for the RichTextEditor component. */
export interface RichTextEditorProps {
  contentHtml: string;
  onChange: (nextHtml: string) => void;
  onSubmitShortcut?: () => void;
  autoFocus?: boolean;
  placeholder?: string;
  disabled?: boolean;
  ariaLabel?: string;
}

/** Prevents toolbar mouse clicks from blurring the TipTap selection. */
function preventToolbarMouseDown(event: MouseEvent<HTMLButtonElement>): void {
  event.preventDefault();
}

/** Builds the CSS class string for a formatting toolbar button. */
function getToolbarButtonClass(isActive: boolean): string {
  if (isActive) {
    return `${styles.toolbarButton} ${styles.toolbarButtonActive}`;
  }
  return styles.toolbarButton;
}

/**
 * Renders a TipTap rich-text editor tailored for Kith relationship notes.
 */
export function RichTextEditor({
  contentHtml,
  onChange,
  onSubmitShortcut,
  autoFocus = false,
  placeholder = 'What did you talk about? Any plans, milestones, or details to remember…',
  disabled = false,
  ariaLabel = 'Note content',
}: RichTextEditorProps): ReactElement {
  const lastEmittedHtmlRef = useRef<string>(contentHtml);
  const onChangeRef = useRef<(nextHtml: string) => void>(onChange);
  const onSubmitShortcutRef = useRef<(() => void) | undefined>(onSubmitShortcut);
  const hasAutoFocusedRef = useRef<boolean>(false);
  const [, setToolbarTick] = useState<number>(0);

  useEffect(() => {
    onChangeRef.current = onChange;
    onSubmitShortcutRef.current = onSubmitShortcut;
  }, [onChange, onSubmitShortcut]);

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        heading: false,
        codeBlock: false,
        blockquote: false,
        code: false,
        horizontalRule: false,
        underline: false,
        link: false,
        strike: false,
      }),
      Underline,
      Placeholder.configure({
        placeholder,
      }),
    ],
    content: contentHtml,
    editable: !disabled,
    editorProps: {
      attributes: {
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': ariaLabel,
      },
      handleKeyDown: (_view, event) => {
        if (
          (event.metaKey || event.ctrlKey) &&
          event.key === 'Enter' &&
          onSubmitShortcutRef.current !== undefined
        ) {
          event.preventDefault();
          onSubmitShortcutRef.current();
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: activeEditor, transaction }) => {
      if (!transaction.docChanged) {
        return;
      }
      const nextHtml = activeEditor.getHTML();
      lastEmittedHtmlRef.current = nextHtml;
      onChangeRef.current(nextHtml);
    },
    onTransaction: () => {
      setToolbarTick((tick) => tick + 1);
    },
  });

  useEffect(() => {
    if (editor === null) {
      return;
    }
    if (contentHtml === lastEmittedHtmlRef.current) {
      return;
    }
    if (editor.getHTML() !== contentHtml) {
      editor.commands.setContent(contentHtml, { emitUpdate: false });
    }
    lastEmittedHtmlRef.current = contentHtml;
  }, [editor, contentHtml]);

  useEffect(() => {
    if (editor !== null) {
      editor.setEditable(!disabled, false);
    }
  }, [editor, disabled]);

  useEffect(() => {
    if (editor !== null && autoFocus && !hasAutoFocusedRef.current) {
      hasAutoFocusedRef.current = true;
      editor.commands.focus('end');
    }
  }, [editor, autoFocus]);

  const isBold = editor?.isActive('bold') ?? false;
  const isItalic = editor?.isActive('italic') ?? false;
  const isUnderline = editor?.isActive('underline') ?? false;
  const isBulletList = editor?.isActive('bulletList') ?? false;
  const isOrderedList = editor?.isActive('orderedList') ?? false;
  const isToolbarDisabled = disabled || editor === null;

  const shellClass = disabled
    ? `${styles.editorShell} ${styles.editorShellDisabled}`
    : styles.editorShell;

  return (
    <div className={shellClass}>
      <div
        className={styles.toolbar}
        role="toolbar"
        aria-label="Note formatting"
      >
        <button
          id="toolbar-bold-button"
          type="button"
          className={getToolbarButtonClass(isBold)}
          aria-pressed={isBold}
          aria-label="Bold"
          title="Bold"
          disabled={isToolbarDisabled}
          onMouseDown={preventToolbarMouseDown}
          onClick={() => editor?.chain().focus().toggleBold().run()}
        >
          <Bold size={17} strokeWidth={2.2} aria-hidden="true" />
        </button>

        <button
          id="toolbar-italic-button"
          type="button"
          className={getToolbarButtonClass(isItalic)}
          aria-pressed={isItalic}
          aria-label="Italic"
          title="Italic"
          disabled={isToolbarDisabled}
          onMouseDown={preventToolbarMouseDown}
          onClick={() => editor?.chain().focus().toggleItalic().run()}
        >
          <Italic size={17} strokeWidth={2.1} aria-hidden="true" />
        </button>

        <button
          id="toolbar-underline-button"
          type="button"
          className={getToolbarButtonClass(isUnderline)}
          aria-pressed={isUnderline}
          aria-label="Underline"
          title="Underline"
          disabled={isToolbarDisabled}
          onMouseDown={preventToolbarMouseDown}
          onClick={() => editor?.chain().focus().toggleUnderline().run()}
        >
          <UnderlineIcon size={17} strokeWidth={2.1} aria-hidden="true" />
        </button>

        <span className={styles.toolbarDivider} aria-hidden="true" />

        <button
          id="toolbar-bullet-list-button"
          type="button"
          className={getToolbarButtonClass(isBulletList)}
          aria-pressed={isBulletList}
          aria-label="Bullet list"
          title="Bullet list"
          disabled={isToolbarDisabled}
          onMouseDown={preventToolbarMouseDown}
          onClick={() => editor?.chain().focus().toggleBulletList().run()}
        >
          <List size={18} strokeWidth={2} aria-hidden="true" />
        </button>

        <button
          id="toolbar-ordered-list-button"
          type="button"
          className={getToolbarButtonClass(isOrderedList)}
          aria-pressed={isOrderedList}
          aria-label="Numbered list"
          title="Numbered list"
          disabled={isToolbarDisabled}
          onMouseDown={preventToolbarMouseDown}
          onClick={() => editor?.chain().focus().toggleOrderedList().run()}
        >
          <ListOrdered size={18} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>

      <div className={`tiptap-editor note-prose ${styles.editorBody}`}>
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}
