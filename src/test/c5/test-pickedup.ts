// C5: pickedup. Call pickup: an outgoing call that is still ringing can be
// taken over by an INVITE with Replaces (VoIP test_174 of the PAL).

import { once } from 'events';
import type { RTCSession } from '../../RTCSession';
import { header, method, tag } from '../include/sipMessage';
import { installWebRTC } from '../include/webrtc';
import {
	CalleePeer,
	finish,
	PEER_TAG,
	PEER_URI,
	PICKER_URI,
	replacesStatuses,
	sendReplaces,
	settle,
	startedUA,
} from './include/peers';

import '../include/common';

describe('C5: call pickup of a ringing outgoing call', () => {
	beforeEach(() => {
		installWebRTC();
	});

	test('the INVITE with Replaces is accepted, and the ringing call cancelled', async () => {
		const socket = new CalleePeer([{ code: 100 }, { code: 180 }]);
		const ua = await startedUA(socket);

		const session = ua.call(PEER_URI, {
			mediaConstraints: { audio: true, video: false },
		});

		await once(session, 'progress');

		// The application takes the call over, as the PAL does.
		session.on('replaces', event => event.accept());

		const picked: Promise<RTCSession> = new Promise(resolve => {
			ua.on('newRTCSession', event => {
				if (event.originator === 'remote') {
					resolve(event.session);
				}
			});
		});

		const invite = socket.invite;

		sendReplaces(
			socket,
			header(invite, 'Call-ID'),
			tag(header(invite, 'From'))!,
			PEER_TAG
		);

		const pickup = await picked;

		pickup.answer({ mediaConstraints: { audio: true, video: false } });

		await once(pickup, 'confirmed');
		await settle();

		const from = pickup.remote_identity?.uri.toString();
		const replacedCancelled = socket.sent.some(
			message =>
				method(message) === 'CANCEL' &&
				header(message, 'Call-ID') === header(invite, 'Call-ID')
		);

		await finish(ua, pickup);

		expect(from).toBe(PICKER_URI);
		expect(replacesStatuses(socket)).toEqual([100, 180, 200]);
		expect(replacedCancelled).toBe(true);
		expect(session.isEnded()).toBe(true);
	});
});
