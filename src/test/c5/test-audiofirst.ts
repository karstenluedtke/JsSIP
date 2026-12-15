// C5: audiofirst. The audio tracks of the local stream are added to the
// peer connection first, so that the audio transceivers come first.

import { once } from 'events';
import {
	FakeMediaStreamTrack,
	installWebRTC,
	MockMediaStream,
	type MockRTCPeerConnection,
} from '../include/webrtc';
import {
	CalleePeer,
	CallerPeer,
	finish,
	PEER_URI,
	receiveCall,
	startedUA,
} from './include/peers';

import '../include/common';

/**
 * A stream that lists its video track before its audio track.
 */
function videoFirstStream(): MediaStream {
	return new MockMediaStream([
		new FakeMediaStreamTrack({ kind: 'video' }),
		new FakeMediaStreamTrack({ kind: 'audio' }),
	]) as unknown as MediaStream;
}

function senderKinds(connection: unknown): string[] {
	return (connection as MockRTCPeerConnection)
		.getSenders()
		.map(sender => sender.track.kind);
}

describe('C5: audio tracks first', () => {
	beforeEach(() => {
		installWebRTC();
	});

	test('in an outgoing call', async () => {
		const socket = new CalleePeer();
		const ua = await startedUA(socket);

		const session = ua.call(PEER_URI, { mediaStream: videoFirstStream() });

		await once(session, 'confirmed');

		const kinds = senderKinds(session.connection);

		await finish(ua, session);

		expect(kinds).toEqual(['audio', 'video']);
	});

	test('in an answered call', async () => {
		const socket = new CallerPeer();
		const { ua, session } = await receiveCall(socket);

		session.answer({ mediaStream: videoFirstStream() });

		await once(session, 'confirmed');

		const kinds = senderKinds(session.connection);

		await finish(ua, session);

		expect(kinds).toEqual(['audio', 'video']);
	});
});
