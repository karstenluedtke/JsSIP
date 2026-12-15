// C5: remoteHold. An initial offer or answer can already put us on hold:
// every stream sendonly or inactive, or the connection address 0.0.0.0
// (RFC 2543).

import { once } from 'events';
import {
	type FakeMediaStreamTrack,
	installWebRTC,
	MockRTCPeerConnection,
	sdp,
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

const SENDONLY = sdp(4001).replace('a=sendrecv', 'a=sendonly');
const ZERO_ADDRESS = sdp(4002).replace(
	'c=IN IP4 127.0.0.1',
	'c=IN IP4 0.0.0.0'
);

/**
 * Gives the mock peer connection the audio transceiver that
 * setRemoteDescription() creates for an offer, and records the tracks that
 * are put on its sender.
 */
function withTransceivers(): FakeMediaStreamTrack[] {
	const assigned: FakeMediaStreamTrack[] = [];

	Object.assign(MockRTCPeerConnection.prototype, {
		getTransceivers: () => [
			{
				receiver: { track: { kind: 'audio' } },
				sender: {
					replaceTrack: (track: FakeMediaStreamTrack): Promise<void> => {
						assigned.push(track);

						return Promise.resolve();
					},
				},
			},
		],
	});

	return assigned;
}

describe('C5: on hold from the start', () => {
	test('an incoming call offered sendonly', async () => {
		const stream = installWebRTC();
		const assigned = withTransceivers();

		const socket = new CallerPeer();
		const { ua, session } = await receiveCall(socket, SENDONLY);

		session.answer({ mediaConstraints: { audio: true, video: false } });

		await once(session, 'confirmed');

		const hold = session.isOnHold();

		await finish(ua, session);

		expect(hold).toEqual({ local: false, remote: true });
		// The local track waits on the transceiver for the call to resume.
		expect(assigned).toEqual(stream.getAudioTracks());
	});

	test('an incoming call offered with the address 0.0.0.0', async () => {
		installWebRTC();
		withTransceivers();

		const socket = new CallerPeer();
		const { ua, session } = await receiveCall(socket, ZERO_ADDRESS);

		session.answer({ mediaConstraints: { audio: true, video: false } });

		await once(session, 'confirmed');

		const hold = session.isOnHold();

		await finish(ua, session);

		expect(hold).toEqual({ local: false, remote: true });
	});

	test('an outgoing call answered sendonly', async () => {
		installWebRTC();

		const socket = new CalleePeer([
			{ code: 100 },
			{ code: 200, body: SENDONLY, contentType: 'application/sdp' },
		]);
		const ua = await startedUA(socket);

		const session = ua.call(PEER_URI, {
			mediaConstraints: { audio: true, video: false },
		});

		await once(session, 'confirmed');

		const hold = session.isOnHold();

		await finish(ua, session);

		expect(hold).toEqual({ local: false, remote: true });
	});

	test('an incoming call offered sendrecv is not on hold', async () => {
		installWebRTC();

		const socket = new CallerPeer();
		const { ua, session } = await receiveCall(socket);

		session.answer({ mediaConstraints: { audio: true, video: false } });

		await once(session, 'confirmed');

		const hold = session.isOnHold();

		await finish(ua, session);

		expect(hold).toEqual({ local: false, remote: false });
	});
});
