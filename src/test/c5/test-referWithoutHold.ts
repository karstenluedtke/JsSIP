// C5: referWithoutHold (#431758). After accepting a REFER the peer sent
// without putting us on hold first, the next offer that does not hold is
// reported as 'unhold', as the transferred call resumes.

import { once } from 'events';
import { installWebRTC } from '../include/webrtc';
import { CalleePeer, finish, placeCall, settle } from './include/peers';

import '../include/common';

describe('C5: a REFER received without hold', () => {
	beforeEach(() => {
		installWebRTC();
	});

	test("the next offer reports 'unhold'", async () => {
		const socket = new CalleePeer();
		const { ua, session } = await placeCall(socket);

		const unholds: string[] = [];

		session.on('unhold', event => unholds.push(event.originator));

		const asked = once(session, 'refer');

		socket.sendInDialog('REFER', ['Refer-To: <sip:carol@example.com>']);

		const [refer] = await asked;

		refer.accept(() => {}, {
			mediaConstraints: { audio: true, video: false },
		});
		await settle();

		const beforeOffer = [...unholds];

		socket.reinvite();
		await settle();

		const afterOffer = [...unholds];

		socket.reinvite();
		await settle();

		await finish(ua, session);

		expect(beforeOffer).toEqual([]);
		expect(afterOffer).toEqual(['remote']);
		// Only once.
		expect(unholds).toEqual(['remote']);
	});
});
