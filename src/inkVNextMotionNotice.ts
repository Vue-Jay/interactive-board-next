/** A peer changed the selection between durable sends, with no uncertainty
 * about already committed work. Keep the editor open and discard only preview. */
export class BoardMotionInterruption extends Error{
  readonly hasCommittedStep:boolean;
  constructor(hasCommittedStep=false){
    super(hasCommittedStep?"Другой участник изменил выделение. Подтверждённое перемещение сохранено; выдели объекты снова.":
      "Другой участник изменил выделение. Выдели объекты снова.");
    this.hasCommittedStep=hasCommittedStep;
  }
}
