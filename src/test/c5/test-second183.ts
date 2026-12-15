// C5: second183. A second 180/183 with SDP, after an early answer was taken,
// is processed as well, e.g. when early media moves to another announcement.

import { once } from 'events';
import {
	type Description,
	installWebRTC,
	MockRTCPeerConnection,
	sdp,
} from '../include/webrtc';
import {
	CalleePeer,
	finish,
	PEER_URI,
	settle,
	startedUA,
} from './include/peers';

import '../include/common';

const FIRST_EARLY = sdp(2001);
const SECOND_EARLY = sdp(2002);

/**
 * Makes the mock peer connection refuse an answer without a local offer
 * pending, as a browser does. Without it the mock takes any answer.
 */
function strictAboutAnswers(): void {
	const setRemoteDescription =
		MockRTCPeerConnection.prototype.setRemoteDescription;

	MockRTCPeerConnection.prototype.setRemoteDescription = function (
		this: MockRTCPeerConnection,
		description: Description
	): Promise<void> {
		if (
			description.type === 'answer' &&
			this.signalingState !== 'have-local-offer'
		) {
			return Promise.reject(
				new Error(`answer in signaling state ${this.signalingState}`)
			);
		}

		return setRemoteDescription.call(this, description);
	};
}

describe('C5: a second 183 with SDP', () => {
	beforeAll(() => {
		strictAboutAnswers();
	});

	beforeEach(() => {
		installWebRTC();
	});

	test('its SDP becomes the remote description', async () => {
		const socket = new CalleePeer([
			{ code: 100 },
			{ code: 183, body: FIRST_EARLY },
		]);
		const ua = await startedUA(socket);

		const session = ua.call(PEER_URI, {
			mediaConstraints: { audio: true, video: false },
		});

		await once(session, 'progress');
		await settle();

		const afterFirst = session.connection!.remoteDescription?.sdp;

		socket.respond(socket.invite, {
			code: 183,
			body: SECOND_EARLY,
			contentType: 'application/sdp',
		});
		await settle();

		const afterSecond = session.connection!.remoteDescription?.sdp;

		await finish(ua, session);

		expect(afterFirst).toBe(FIRST_EARLY);
		expect(afterSecond).toBe(SECOND_EARLY);
	});
});
