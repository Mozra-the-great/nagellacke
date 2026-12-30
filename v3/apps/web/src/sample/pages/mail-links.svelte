<script lang="ts">
  import { Link } from '@mozra-the-great/kern';
  import AccountLinkPage from '../../pages/AccountLinkPage.svelte';
  import { accountRouteForHash } from '../../utils/account';

  let { demo }: { demo: boolean } = $props();

  // svelte-ignore state_referenced_locally
  if (demo) {
    // Nothing leaves the page: tokens starting with "x" are refused, all others work.
    window.fetch = async (_url, init) => {
      await new Promise((resolve) => setTimeout(resolve, 800));
      const { token } = JSON.parse(String(init?.body)) as { token: string };
      return token.startsWith('x')
        ? Response.json({ error: 'Der Link ist ungültig oder abgelaufen.' }, { status: 400 })
        : Response.json({ ok: true, email: 'oma@example.org' });
    };
  }

  const paths = ['#/passwort-neu', '#/email-bestaetigen', '#/bericht-bestaetigen', '#/bericht-abbestellen'];
  let hash = $state(location.hash);
  const route = $derived(accountRouteForHash(hash));
</script>

<svelte:window onhashchange={() => { hash = location.hash; }} />

{#if route}
  <AccountLinkPage {route} onDone={() => { location.hash = ''; }} />
{:else}
  <ul>
    {#each paths as path (path)}
      <li><Link href="{path}?token=ab">{path}</Link> (<Link href="{path}?token=x">abgelaufen</Link>)</li>
    {/each}
  </ul>
{/if}
