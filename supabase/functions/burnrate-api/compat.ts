import { Buffer } from 'node:buffer';
import process from 'node:process';

if (!('Buffer' in globalThis)) Object.defineProperty(globalThis, 'Buffer', { value: Buffer });
if (!('process' in globalThis)) Object.defineProperty(globalThis, 'process', { value: process });
