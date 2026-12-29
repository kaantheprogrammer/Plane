import { test } from 'vitest';
import { airliner } from './cards';
test('b738 uçuş kartı', () => { airliner('b738'); }, 60000);
