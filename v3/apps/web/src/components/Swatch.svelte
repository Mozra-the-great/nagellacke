<script lang="ts">
  interface Props {
    /** The colour of the polish, `#rrggbb`. */
    color: string;
    size?: 'sm' | 'md';
    title?: string;
  }
  let { color, size = 'md', title }: Props = $props();
</script>

<!-- Decorative: whoever renders it names the polish in text. -->
<span class="swatch {size}" style:background={color} {title} aria-hidden="true"></span>

<style>
  .swatch {
    display: block;
    flex: none;
    width: 40px;
    height: 40px;
    border-radius: 50%;
    /* Keeps a colour close to the page background visible in both themes. */
    border: var(--k-border-w) solid var(--k-border);
    forced-color-adjust: none;
  }
  .sm {
    width: 28px;
    height: 28px;
  }
</style>
