import type { SupportedLanguage } from '@/shared/types';

export interface LanguageMetadata {
  id: SupportedLanguage;
  displayName: string;
  monacoId: string;
  extension: string;
  ioGuidance: string;
  starterHint: string;
}

export const LANGUAGE_CONFIGS: Record<SupportedLanguage, LanguageMetadata> = {
  C: {
    id: 'C',
    displayName: 'C (GCC)',
    monacoId: 'c',
    extension: '.c',
    ioGuidance:
      'Use standard headers (<stdio.h>, <stdlib.h>, <string.h>). Use scanf/fgets carefully when reading stdin if standard input is required, and return 0 from main().',
    starterHint: '#include <stdio.h>',
  },
  'C++': {
    id: 'C++',
    displayName: 'C++ (G++)',
    monacoId: 'cpp',
    extension: '.cpp',
    ioGuidance:
      'Use standard C++ headers (<iostream>, <vector>, <string>, <algorithm>). Use fast I/O (ios::sync_with_stdio(false); cin.tie(nullptr);) when reading stdin.',
    starterHint: '#include <iostream>',
  },
  Java: {
    id: 'Java',
    displayName: 'Java',
    monacoId: 'java',
    extension: '.java',
    ioGuidance:
      'Include required imports (java.util.*, java.io.*). Use class Main if full program entry point is expected, or preserve the exact class/method signature if provided.',
    starterHint: 'public class Main {',
  },
  Python: {
    id: 'Python',
    displayName: 'Python 3',
    monacoId: 'python',
    extension: '.py',
    ioGuidance:
      'Use Python 3 standard library only (sys.stdin.read / input()). Avoid third-party packages.',
    starterHint: 'import sys',
  },
  JavaScript: {
    id: 'JavaScript',
    displayName: 'JavaScript (Node.js)',
    monacoId: 'javascript',
    extension: '.js',
    ioGuidance:
      'Use Node.js standard input reading via fs.readFileSync(0, "utf8") when stdin is required, or keep the required function signature when provided.',
    starterHint: "const fs = require('fs');",
  },
};

export function getLanguageConfig(language: SupportedLanguage): LanguageMetadata {
  return LANGUAGE_CONFIGS[language];
}
