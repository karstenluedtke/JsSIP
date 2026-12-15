// C5: terminated. Once the session that accepted a REFER is terminated, the
// ReferNotifier sends no more NOTIFYs about the call to the transfer target.
//
// NOTE: Since jssip 3.15 upstream sends none here either, for want of a
// dialog to send them within; the C5 change still covers a terminated
// session whose dialog lives on.

import { once } from 'events';
import { installWebRTC } from '../include/webrtc';
import { CalleePeer, finish, placeCall, settle } from './include/peers';

import '../include/common';

const TARGET_URI = 'sip:carol@example.com';

describe('C5: no NOTIFY for a REFER once the session is terminated', () => {
	beforeEach(() => {
		installWebRTC();
	});

	test('the transfer target answers after the BYE', async () => {
		const socket = new CalleePeer();
		const { ua, session } = await placeCall(socket);

		// The call to the transfer target only rings, for now.
		socket.initialReplies = [[{ code: 100 }, { code: 180 }]];

		const asked = once(session, 'refer');

		socket.sendInDialog('REFER', [`Refer-To: <${TARGET_URI}>`]);

		const [refer] = await asked;

		refer.accept(() => {}, {
			mediaConstraints: { audio: true, video: false },
		});

		await settle();

		const notifiedWhileUp = socket.requests('NOTIFY').length;
		const ended = once(session, 'ended');

		session.terminate();
		await ended;

		const notifiedBeforeAnswer = socket.requests('NOTIFY').length;

		// Now the target answers.
		socket.respond(socket.requests('INVITE')[1]!, { code: 200, body: true });

		await settle();
		await finish(ua);

		// The ringing was reported while the session was up.
		expect(notifiedWhileUp).toBeGreaterThan(0);
		expect(socket.requests('NOTIFY')).toHaveLength(notifiedBeforeAnswer);
	});
});
