// Development-only entry of the design sample (#468): sample.html is not part of the
// production build, which only knows index.html.
import '@mozra-the-great/kern/themes/flower.css';
import '../theme/figtree.css';
import './sample.css';
import { mount } from 'svelte';
import { de, registerStrings, setLocale } from '@mozra-the-great/kern';
import { followSystemTheme } from '../theme/followSystem';
import Sample from './Sample.svelte';

followSystemTheme();
registerStrings('de', de);
setLocale('de');
mount(Sample, { target: document.getElementById('app')! });
