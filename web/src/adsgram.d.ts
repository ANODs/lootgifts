// The <adsgram-task> web component from AdsGram's SDK (https://docs.adsgram.ai/publisher/typescript).
import type { DetailedHTMLProps, HTMLAttributes } from 'react';

type AdsgramTaskAttributes = DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
  'data-block-id': string;
  'data-debug'?: boolean | 'true' | 'false';
  'data-debug-console'?: boolean | 'true' | 'false';
  class?: string;
};

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'adsgram-task': AdsgramTaskAttributes;
    }
  }
}
