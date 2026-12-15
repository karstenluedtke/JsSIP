// C5: empty.INFO. An INFO without a body and Content-Type, as used for
// keep-alive, is answered 200 (RFC 2976 section 2.2: a Content-Type is not
// needed without a body).

import { header, status } from '../include/sipMessage';
import { installWebRTC } from '../include/webrtc';
import { CalleePeer, finish, placeCall, settle } from './include/peers';

import '../include/common';

describe('C5: an INFO without a body', () => {
	beforeEach(() => {
		installWebRTC();
	});

	test('is answered 200', async () => {
		const socket = new CalleePeer();
		const { ua, session } = await placeCall(socket);

		socket.sendInDialog('INFO');

		await settle();
		await finish(ua, session);

		const answer = socket.responses('INFO')[0]!;

		expect(status(answer)).toBe(200);
		expect(header(answer, 'Content-Length')).toBe('0');
	});

	test('with a body but no Content-Type, it is still turned down', async () => {
		const socket = new CalleePeer();
		const { ua, session } = await placeCall(socket);

		socket.sendInDialog('INFO', [], { body: 'what is this' });

		await settle();
		await finish(ua, session);

		expect(status(socket.responses('INFO')[0]!)).toBe(415);
	});
});
