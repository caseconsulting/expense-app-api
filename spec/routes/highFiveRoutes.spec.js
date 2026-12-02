const HighFiveRoutes = require('../../routes/highFiveRoutes');
const ExpenseRoutes = require('../../routes/expenseRoutes');
const DatabaseModify = require('../../js/databaseModify');

describe('highFiveRoutes', () => {
  const EXPENSE_ID = '{expenseId}';
  const DONOR_ID = '{donorId}';
  const RECIPIENT_ID = '{recipientId}';
  const RECIPIENT_EMAIL = '{recipientEmail}';

  const GIFT_CARD = {
    creationRequestId: '{creationRequestId}',
    gcId: '{gcId}',
    gcClaimCode: '{gcClaimCode}',
    status: 'SUCCESS'
  };

  let highFiveRoutes, employeeDynamo, giftCardDynamo, req, res, expenseUpdate, expenseUpdateInDB;

  beforeEach(() => {
    employeeDynamo = jasmine.createSpyObj('employeeDynamo', ['getEntry']);
    giftCardDynamo = jasmine.createSpyObj('giftCardDynamo', ['addToDB']);
    res = jasmine.createSpyObj('res', ['status', 'send']);
    res.status.and.returnValue(res);

    highFiveRoutes = new HighFiveRoutes();
    highFiveRoutes.employeeDynamo = employeeDynamo;
    highFiveRoutes.giftCardDynamo = giftCardDynamo;

    // the route reimburses through a module-level ExpenseRoutes instance
    expenseUpdate = spyOn(ExpenseRoutes.prototype, '_update');
    expenseUpdateInDB = spyOn(DatabaseModify.prototype, 'updateEntryInDB');

    req = {
      body: { id: EXPENSE_ID, employeeId: DONOR_ID, recipient: RECIPIENT_ID, note: '{note}' },
      employee: { email: RECIPIENT_EMAIL }
    };

    spyOn(highFiveRoutes, '_getGiftCard').and.returnValue(Promise.resolve(GIFT_CARD));
    spyOn(highFiveRoutes, '_sendGiftCardEmail').and.returnValue(Promise.resolve());
    employeeDynamo.getEntry.and.callFake((id) => Promise.resolve({ id, email: RECIPIENT_EMAIL, firstName: id }));
    expenseUpdate.and.returnValue(Promise.resolve({ id: EXPENSE_ID }));
    expenseUpdateInDB.and.callFake((expense) => Promise.resolve({ id: expense.id, employeeId: DONOR_ID }));
    giftCardDynamo.addToDB.and.callFake((giftCard) => Promise.resolve(giftCard));
  });

  describe('_processHighFive', () => {
    describe('when every step succeeds', () => {
      it('should reimburse the expense, store the gift card and respond 200', async () => {
        await highFiveRoutes._processHighFive(req, res);

        expect(expenseUpdateInDB).toHaveBeenCalledTimes(1);
        expect(giftCardDynamo.addToDB).toHaveBeenCalledTimes(1);
        expect(res.status).toHaveBeenCalledWith(200);
        expect(res.send).toHaveBeenCalledWith({ id: EXPENSE_ID, employeeId: DONOR_ID, emailSent: true });
      });
    }); // END when every step succeeds

    describe('when generating the gift card fails', () => {
      beforeEach(() => {
        highFiveRoutes._getGiftCard.and.rejectWith(new Error('Insufficient funds'));
      });

      it('should respond 500 without emailing or reimbursing the expense', async () => {
        await highFiveRoutes._processHighFive(req, res);

        expect(highFiveRoutes._sendGiftCardEmail).not.toHaveBeenCalled();
        expect(expenseUpdate).not.toHaveBeenCalled();
        expect(expenseUpdateInDB).not.toHaveBeenCalled();
        expect(giftCardDynamo.addToDB).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(500);
        expect(res.send).toHaveBeenCalledWith({
          code: 500,
          message: 'Failed to generate gift card, please check balance and try again later. Expense not reimbursed.'
        });
      });
    }); // END when generating the gift card fails

    describe('when emailing the gift card fails', () => {
      beforeEach(() => {
        highFiveRoutes._sendGiftCardEmail.and.rejectWith(new Error('SES error'));
      });

      it('should still reimburse the expense and respond 200 with emailSent false', async () => {
        await highFiveRoutes._processHighFive(req, res);

        expect(expenseUpdateInDB).toHaveBeenCalledTimes(1);
        expect(giftCardDynamo.addToDB).toHaveBeenCalledWith(jasmine.objectContaining({ emailSent: false }));
        expect(res.status).toHaveBeenCalledWith(200);
        expect(res.send).toHaveBeenCalledWith({ id: EXPENSE_ID, employeeId: DONOR_ID, emailSent: false });
      });
    }); // END when emailing the gift card fails

    describe('when reimbursing the expense fails', () => {
      beforeEach(() => {
        expenseUpdateInDB.and.rejectWith(new Error('DynamoDB error'));
      });

      it('should respond 500 asking for a manual reimbursement', async () => {
        await highFiveRoutes._processHighFive(req, res);

        expect(highFiveRoutes._sendGiftCardEmail).toHaveBeenCalledTimes(1);
        expect(res.status).toHaveBeenCalledWith(500);
        expect(res.status).not.toHaveBeenCalledWith(200);
        expect(res.send).toHaveBeenCalledWith({
          code: 500,
          message: 'Please manually reimburse expense. Gift Card was sent to employee.'
        });
      });
    }); // END when reimbursing the expense fails

    describe('when storing the gift card fails', () => {
      beforeEach(() => {
        giftCardDynamo.addToDB.and.rejectWith(new Error('DynamoDB error'));
      });

      it('should still respond 200 with the reimbursed expense', async () => {
        await highFiveRoutes._processHighFive(req, res);

        expect(expenseUpdateInDB).toHaveBeenCalledTimes(1);
        expect(res.status).toHaveBeenCalledWith(200);
        expect(res.send).toHaveBeenCalledWith({ id: EXPENSE_ID, employeeId: DONOR_ID, emailSent: true });
      });
    }); // END when storing the gift card fails
  }); // END _processHighFive
}); // END highFiveRoutes
