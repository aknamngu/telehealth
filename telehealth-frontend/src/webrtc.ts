let activePeer: RTCPeerConnection | null = null;

export function getActivePeer() { return activePeer; }
export function setActivePeer(peer: RTCPeerConnection | null) { activePeer = peer; }

export function rtcConfiguration(): RTCConfiguration {
  const iceServers: RTCIceServer[] = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];
  const urls = import.meta.env.VITE_TURN_URL?.trim();
  if (urls) iceServers.push({
    urls: urls.split(',').map((url: string) => url.trim()).filter(Boolean),
    username: import.meta.env.VITE_TURN_USERNAME,
    credential: import.meta.env.VITE_TURN_CREDENTIAL,
  });
  return { iceServers };
}

// Trickle ICE can arrive before the SDP. Retain it until the remote description is set.
export class PendingIce {
  private candidates: RTCIceCandidateInit[] = [];
  async add(peer: RTCPeerConnection, candidate: RTCIceCandidateInit) {
    if (!peer.remoteDescription) {
      if (this.candidates.length < 256) this.candidates.push(candidate);
      return;
    }
    await peer.addIceCandidate(candidate);
  }
  async flush(peer: RTCPeerConnection) {
    const queued = this.candidates.splice(0);
    for (const candidate of queued) {
      try { await peer.addIceCandidate(candidate); }
      catch (error) { console.warn('ICE candidate rejected', error); }
    }
  }
  clear() { this.candidates = []; }
}

export function attachMedia(node: HTMLVideoElement | null, stream: MediaStream | null) {
  if (!node || !stream) return;
  if (node.srcObject !== stream) node.srcObject = stream;
  void node.play().catch(() => { /* user can tap play if autoplay is blocked */ });
}
