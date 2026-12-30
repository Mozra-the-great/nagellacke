<script lang="ts">
  import { tick } from 'svelte';
  import type { Snippet } from 'svelte';
  import { Alert, Button, Card, Checkbox, Input } from '@mozra-the-great/kern';
  import { resetPassword } from '../utils/account';
  import { errorText } from '../utils/errorText';
  import Page from './Page.svelte';

  let { token, onDone, before }: { token: string; onDone: () => void; before: Snippet } = $props();

  let password = $state('');
  let repeat = $state('');
  let removePasskeys = $state(false);
  let status = $state<'idle' | 'loading' | 'done'>('idle');
  let mismatch = $state(false);
  let error = $state('');
  let form = $state<HTMLFormElement>();

  async function submit(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (status === 'loading') return;
    error = '';
    mismatch = password !== repeat;
    if (mismatch) {
      form?.querySelector<HTMLInputElement>('[name="repeat"]')?.focus();
      return;
    }
    status = 'loading';
    try {
      await resetPassword(token, password, removePasskeys);
      status = 'done';
    } catch (e) {
      error = errorText(e);
      status = 'idle';
      // The button was disabled while waiting, which drops the keyboard focus.
      await tick();
      form?.querySelector<HTMLButtonElement>('[type="submit"]')?.focus();
    }
  }
</script>

<Page title={status === 'done' ? 'Passwort geändert' : 'Neues Passwort festlegen'} width="content" {before}>
  <Card as="div">
    <div>
      <!-- There from the start, so that screen readers announce what appears in it. -->
      <div role="status">
        {#if status === 'done'}
          <p>
            Du kannst dich jetzt mit dem neuen Passwort anmelden. Alle bisherigen Sitzungen dieses Kontos sind beendet,
            auch auf anderen Geräten.
            {#if removePasskeys}
              Alle Passkeys dieses Kontos sind entfernt; richte deine eigenen bei Bedarf unter Einstellungen → Sicherheit neu ein.
            {:else}
              Passkeys gelten weiter: Prüfe nach dem Anmelden unter Einstellungen → Sicherheit die Liste und entferne jeden, den du nicht kennst.
            {/if}
          </p>
        {/if}
      </div>
      {#if status === 'done'}
        <!-- The form with the focus in it is gone; go on where the next step is. -->
        <div class="next"><Button onclick={onDone} {@attach (button: HTMLElement) => button.focus()}>Zur Anmeldung</Button></div>
      {:else}
        <form bind:this={form} onsubmit={submit}>
          <Input
            type="password" name="password" autocomplete="new-password"
            label="Neues Passwort" hint="Mindestens 8 Zeichen." bind:value={password}
          />
          <Input
            type="password" name="repeat" autocomplete="new-password"
            label="Passwort wiederholen" error={mismatch ? 'Die beiden Passwörter stimmen nicht überein.' : undefined}
            oninput={() => { mismatch = false; }} bind:value={repeat}
          />
          <Checkbox
            label="Auch alle Passkeys entfernen (wenn jemand anderes Zugriff auf dein Konto hatte)"
            bind:checked={removePasskeys}
          />
          {#if error}<Alert tone="danger">{error}</Alert>{/if}
          <div>
            <Button type="submit" disabled={password.length < 8 || !repeat} loading={status === 'loading'}>
              {status === 'loading' ? 'Speichere…' : 'Passwort speichern'}
            </Button>
          </div>
        </form>
      {/if}
    </div>
  </Card>
</Page>

<style>
  p {
    margin: 0;
  }
  form {
    display: grid;
    gap: var(--k-space-5);
    max-width: var(--k-width-form);
  }
  .next {
    margin-top: var(--k-space-5);
  }
</style>
