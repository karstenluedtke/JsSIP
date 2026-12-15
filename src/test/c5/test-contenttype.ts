// C5: contenttype. An SDP whose Content-Type carries parameters, such as
// 'application/sdp;charset=UTF-8', is taken like plain application/sdp.

import { once } from 'events';
import type { RTCSession } from '../../RTCSession';
import { status } from '../include/sipMessage';
import { installWebRTC } from '../include/webrtc';
import {
	CalleePeer,
	CallerPeer,
	finish,
	PEER_CONTACT,
	PEER_SDP,
	placeCall,
	settle,
	startedUA,
} from './include/peers';

import '../include/common';

const SDP_WITH_CHARSET = 'application/sdp;charset=UTF-8';

describe('C5: application/sdp with parameters', () => {
	beforeEach(() => {
		installWebRTC();
	});

	test('in a re-INVITE the peer sends', async () => {
		const socket = new CalleePeer();
		const { ua, session } = await placeCall(socket);

		socket.sendInDialog('INVITE', [`Contact: <${PEER_CONTACT}>`], {
			contentType: SDP_WITH_CHARSET,
			body: PEER_SDP,
		});

		await settle();
		await finish(ua, session);

		const reinvite = socket.responses('INVITE').map(r => status(r));

		expect(reinvite).toEqual([100, 200]);
	});

	test('in the answer to a re-INVITE the UA sends', async () => {
		const socket = new CalleePeer();
		const { ua, session } = await placeCall(socket);

		socket.reinviteReplies = [
			[{ code: 200, body: true, contentType: SDP_WITH_CHARSET }],
		];

		const held = await new Promise<boolean>(resolve => {
			session.hold({}, () => resolve(true));
			setTimeout(() => resolve(false), 500);
		});

		await finish(ua, session);

		expect(held).toBe(true);
		// Only the BYE of finish(), none for a refused answer.
		expect(socket.requests('BYE')).toHaveLength(1);
	});

	test('in the offer of an incoming call', async () => {
		const socket = new CallerPeer();
		const ua = await startedUA(socket);

		const reported: Promise<RTCSession> = new Promise(resolve => {
			ua.on('newRTCSession', event => resolve(event.session));
		});

		socket.call(PEER_SDP, { contentType: SDP_WITH_CHARSET });

		const session = await reported;

		session.answer({ mediaConstraints: { audio: true, video: false } });

		await once(session, 'confirmed');

		const remote = session.connection!.remoteDescription;

		await finish(ua, session);

		expect(remote).toEqual({ type: 'offer', sdp: PEER_SDP });
		expect(socket.responses('INVITE').map(r => status(r))).toContain(200);
	});
});
