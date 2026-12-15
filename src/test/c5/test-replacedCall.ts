// C5: replacedCall. When the call that replaces another one is confirmed,
// the replaced call is only terminated if it has not ended meanwhile.

import { once } from 'events';
import type { RTCSession } from '../../RTCSession';
import { header, tag } from '../include/sipMessage';
import { installWebRTC } from '../include/webrtc';
import {
	CalleePeer,
	finish,
	PEER_TAG,
	placeCall,
	replacesStatuses,
	sendReplaces,
	settle,
} from './include/peers';

import '../include/common';

describe('C5: the replaced call ends before the replacing one is confirmed', () => {
	beforeEach(() => {
		installWebRTC();
	});

	test('confirming the replacing call does not throw', async () => {
		const socket = new CalleePeer();
		const { ua, session } = await placeCall(socket);

		session.on('replaces', event => event.accept());

		const replacing: Promise<RTCSession> = new Promise(resolve => {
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

		const newSession = await replacing;

		// The replaced call is hung up by its peer first.
		const ended = once(session, 'ended');

		socket.sendInDialog('BYE');
		await ended;

		newSession.answer({ mediaConstraints: { audio: true, video: false } });

		await once(newSession, 'confirmed');
		await settle();

		const thrown = [...socket.thrown];

		await finish(ua, newSession);

		expect(replacesStatuses(socket)).toEqual([100, 180, 200]);
		expect(thrown).toEqual([]);
	});
});
