// C5: answer.late_sdp. Answering an INVITE without SDP, e.g. as a CSTA
// controlled device, the audio and video the application asks for are kept:
// there is no remote offer to tell what to ask for.

import { once } from 'events';
import { body, status } from '../include/sipMessage';
import { installWebRTC } from '../include/webrtc';
import {
	CallerPeer,
	finish,
	PEER_SDP,
	receiveCall,
	settle,
} from './include/peers';

import '../include/common';

/**
 * Records the constraints getUserMedia() is called with.
 */
function recordGetUserMedia(): MediaStreamConstraints[] {
	const calls: MediaStreamConstraints[] = [];
	const mediaDevices = (
		globalThis as unknown as {
			navigator: {
				mediaDevices: {
					getUserMedia: (c: MediaStreamConstraints) => Promise<unknown>;
				};
			};
		}
	).navigator.mediaDevices;
	const getUserMedia = mediaDevices.getUserMedia;

	mediaDevices.getUserMedia = (
		constraints: MediaStreamConstraints
	): Promise<unknown> => {
		calls.push(constraints);

		return getUserMedia(constraints);
	};

	return calls;
}

describe('C5: answering an INVITE without SDP', () => {
	beforeEach(() => {
		installWebRTC();
	});

	test('asks for the audio and video the application wants', async () => {
		const calls = recordGetUserMedia();
		const socket = new CallerPeer();

		socket.autoAck = false;

		const { ua, session } = await receiveCall(socket, null);

		session.answer({ mediaConstraints: { audio: true, video: true } });

		await settle();

		// The offer goes in the 200, and the answer comes in the ACK.
		const ok = socket.responses('INVITE').find(r => status(r) === 200)!;
		const confirmed = once(session, 'confirmed');

		socket.ack(PEER_SDP);
		await confirmed;

		await finish(ua, session);

		expect(calls).toEqual([{ audio: true, video: true }]);
		expect(body(ok)).toMatch(/^v=0/);
	});
});
