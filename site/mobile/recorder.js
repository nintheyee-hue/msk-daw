// Runs on the audio thread: hands the microphone's samples to the page with the time they came in.
class Recorder extends AudioWorkletProcessor {
  process(inputs) {
    const mic = inputs[0]?.[0];
    if (mic) this.port.postMessage({ frame: currentFrame, data: mic.slice(0) });
    return true;
  }
}
registerProcessor('recorder', Recorder);
