import { test } from 'vitest';
import { airliner } from './cards';
test('a320 uçuş kartı', () => { airliner('a320'); }, 60000);
