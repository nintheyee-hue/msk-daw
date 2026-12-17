import { Show } from 'solid-js';
import { CPU_HOT, CPU_SHOW, cpuShare } from '../state/cpuReadout';

/**
 * A plugin's CPU figure where it sits (a mixer effect row, a Channel Rack channel): shown only
 * once it is worth reading, drawn hot when it is a reason a small buffer crackles.
 */
export function CpuTag(props: { share: number | null }) {
  return (
    <Show when={props.share != null && props.share >= CPU_SHOW}>
      <span class={['cputag mono', { hot: (props.share ?? 0) >= CPU_HOT }]}>{cpuShare(props.share ?? 0).replace(' ', '')}</span>
    </Show>
  );
}

/** The tooltip line for a plugin's CPU, or '' when the engine has not reported it. */
export function cpuTip(share: number | null): string {
  return share == null ? '' : '\nCPU: ' + cpuShare(share) + ' of one core';
}
