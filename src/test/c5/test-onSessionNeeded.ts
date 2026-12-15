// C5: onSessionNeeded. For an INVITE with Replaces whose dialog the UA does
// not know, the UA emits 'sessionNeeded', and the application may name the
// session that is to take the INVITE.

import { once } from 'events';
import type { SessionNeededEvent } from '../../UA';
import { installWebRTC } from '../include/webrtc';
import {
	CalleePeer,
	finish,
	PICKER_URI,
	placeCall,
	replacesStatuses,
	sendReplaces,
	settle,
} from './include/peers';

import '../include/common';

describe("C5: 'sessionNeeded' for an unknown dialog", () => {
	beforeEach(() => {
		installWebRTC();
	});

	test('the event names the dialog, and the session named takes the INVITE', async () => {
		const socket = new CalleePeer();
		const { ua, session } = await placeCall(socket);

		const needed: SessionNeededEvent[] = [];

		ua.on('sessionNeeded', event => {
			needed.push({ ...event });
			event.session = session;
		});

		const asked = once(session, 'replaces');

		// Without it the UA refuses any INVITE with a 405.
		ua.on('newRTCSession', () => {});

		sendReplaces(socket, 'server-side-call', 'localtag', 'remotetag');

		const [replaces] = await asked;
		const from = replaces.request.from.uri.toString();

		replaces.reject();
		await settle();
		await finish(ua, session);

		expect(needed).toEqual([
			{
				originator: 'remote',
				call_id: 'server-side-call',
				from_tag: 'remotetag',
				to_tag: 'localtag',
				early_only: undefined,
				session: null,
			},
		]);
		expect(from).toBe(PICKER_URI);
		expect(replacesStatuses(socket)).toEqual([100, 486]);
	});

	test('with no session named, the INVITE is turned down with a 481', async () => {
		const socket = new CalleePeer();
		const { ua, session } = await placeCall(socket);

		ua.on('sessionNeeded', () => {});

		// Without it the UA refuses any INVITE with a 405.
		ua.on('newRTCSession', () => {});

		sendReplaces(socket, 'server-side-call', 'localtag', 'remotetag');

		await settle();
		await finish(ua, session);

		expect(replacesStatuses(socket)).toEqual([100, 481]);
	});

	test('with a session named that has ended, the INVITE is declined with a 603', async () => {
		const socket = new CalleePeer();
		const { ua, session } = await placeCall(socket);

		const ended = once(session, 'ended');

		session.terminate();
		await ended;

		ua.on('sessionNeeded', event => {
			event.session = session;
		});

		// Without it the UA refuses any INVITE with a 405.
		ua.on('newRTCSession', () => {});

		sendReplaces(socket, 'server-side-call', 'localtag', 'remotetag');

		await settle();
		await finish(ua);

		expect(replacesStatuses(socket)).toEqual([100, 603]);
	});
});
